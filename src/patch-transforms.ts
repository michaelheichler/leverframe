
import { applyExplicitProviderEffort } from './patch-transforms-explicit-effort.js';
import { applyRoutingNoticeTransform } from './patch-transforms-routing-notice.js';
import { applyNativeContextPicker } from './patch-transforms-picker.js';
import { resolveAgentModelArray } from './patch-agent-model-schema.js';
import { applyNativeModelKnowledge } from './patch-transforms-model-knowledge.js';
import { applyNativeContextWindow } from './patch-transforms-context-window.js';
import { applyConfiguredModelPicker, shortDisplayName } from './patch-model-options.js';
import { prepareRoutingPatch } from './patch-transforms-routing-composition.js';
import { indexPatchModels, type PatchModelIndex } from './patch-transforms-model-index.js';

export { projectNativeEffort, shortDisplayName } from './patch-model-options.js';
export { ROUTING_RECOVERY_ENTRY } from './patch-transforms-routing-composition.js';

export const PATCH_TRANSFORMS_VERSION = 29;

export interface PatchScriptModelEntry {
  routingEnabled?: true;
  routingRecoveryOnly?: true;
  routingPolicyModelId?: string;
  routingMetadata?: ReturnType<typeof import('./routing-policy-identity.js').routingPreflight>['metadata'];
  routingTargetMetadata?: ReturnType<typeof import('./routing-policy-identity.js').routingPreflight>['targetMetadata'];
  routingPromptPolicy?: import('./model-routing.js').RoutingPromptPolicy;
  accountTag?: string;
  alias?: string;
  context?: number;
  contextSelection?: boolean;

  contextModes?: {
    default: number;
    maximum?: number;
  };

  display?: string;

  capabilities?: string;

  effort?: PatchScriptEffort;

  pickerOnly?: boolean;
}

export interface PatchScriptEffort {
  levels: string[];
  defaultLevel?: string;
}

export type PatchScriptModelConfig = Record<string, PatchScriptModelEntry>;

const PATCH_COMMENT_START = '/' + '*';
const PATCH_COMMENT_END = '*' + '/';


export type PatchSiteStatus = 'OK' | 'SKIP' | 'FAIL';

export interface PatchSiteResult {
  status: PatchSiteStatus;
  name: string;
  extra?: string;
}

export interface ApplyPatchesOutcome {

  content: string;

  results: PatchSiteResult[];
}

export class PatchApplyError extends Error {
  readonly results: PatchSiteResult[];
  constructor(message: string, results: PatchSiteResult[]) {
    super(message);
    this.name = 'PatchApplyError';
    this.results = results;
  }
}

export function formatPatchSiteLine(result: PatchSiteResult): string {
  return '  ' + result.status.padEnd(4) + ' ' + result.name + (result.extra ? ': ' + result.extra : '');
}

interface ApplyOnceOptions {
  marker?: string;
  required?: boolean;
  noopIsSkip?: boolean;
}

type EffortCapability = 'effort' | 'xhigh_effort' | 'max_effort';

class PatchRun {
  js: string;
  readonly report: PatchSiteResult[];

  constructor(js: string, priorResults: PatchSiteResult[]) {
    this.js = js;
    this.report = [...priorResults];
  }

  fail(message: string): never {
    throw new PatchApplyError(message, this.report);
  }

  groups(...values: Array<string | undefined>): string[] {
    return values.map(value => value ?? this.fail('leverframe patch: anchor matched without a required capture group'));
  }

  log(status: PatchSiteStatus, name: string, extra?: string): void {
    this.report.push(extra === undefined ? { status, name } : { status, name, extra });
  }

  requireSite(result: PatchSiteResult): void {
    if (result.status !== 'FAIL') return;
    this.fail('leverframe patch: required patch failed: ' + result.name + ': ' + (result.extra ?? 'unknown error'));
  }

  applyOnce(
    name: string,
    regex: RegExp,
    fn: (match: string, ...groups: string[]) => string,
    { marker, required, noopIsSkip }: ApplyOnceOptions = {},
  ): void {
    if (marker && this.js.includes(marker)) { this.log('SKIP', name, 'already patched'); return; }
    const count = this.js.match(new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g'))?.length ?? 0;
    if (count === 0) {
      this.log('FAIL', name, 'anchor not found');
      if (required) this.fail('leverframe patch: required patch failed: ' + name);
      return;
    }
    if (count > 1) {
      this.log('FAIL', name, 'anchor matched ' + count + ' times (expected 1)');
      if (required) this.fail('leverframe patch: ambiguous anchor: ' + name);
      return;
    }
    const before = this.js;
    this.js = this.js.replace(regex, fn as (substring: string, ...args: unknown[]) => string);
    if (this.js !== before) { this.log('OK', name); return; }
    if (noopIsSkip) { this.log('SKIP', name, 'already patched'); return; }
    this.log('FAIL', name, 'replacement made no change');
    if (required) this.fail(name);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extendAliasArray(arrLiteral: string, identities: string[]): string {
  const toAdd = [...new Set(identities)].filter(alias => !new RegExp('"' + escapeRegExp(alias) + '"').test(arrLiteral));
  if (toAdd.length === 0) return arrLiteral;
  return arrLiteral.replace(/\]\s*$/, ',' + toAdd.map(alias => JSON.stringify(alias)).join(',') + ']');
}

function patchAliasLists(run: PatchRun, models: PatchModelIndex): void {
  run.applyOnce(
    'PATCH 1: Agent tool model enum',
    /((?:\.enum|:[A-Za-z_$][\w$]*)\()(\["sonnet","opus","haiku","fable"(?:,"[^"]+")*\]|[A-Za-z_$][\w$]*)(\)\.optional\(\)\.describe\(`Optional model override for this agent)/,
    (_m, constructorHead = '', arr = '', descriptionHead = '') =>
      constructorHead + extendAliasArray(resolveAgentModelArray(run.js, arr), models.agentIdentities) + descriptionHead,
    { required: true, noopIsSkip: true }
  );

  run.applyOnce(
    'PATCH 3: known-alias validator list',
    /\["sonnet","opus","haiku","fable"(?:,"[^"]+")*,"opusplan"(?:,"[^"]+")*\]/,
    (m) => extendAliasArray(m, models.identities),
    { required: true, noopIsSkip: true }
  );
}

function patchResumeModelFamily(run: PatchRun): void {
  const RESUME_MODEL_MARKER = '/*ccpatch:resume-model*/';
  const RESUME_MODEL_NAME = 'PATCH 11: session-restore model family allowlist';
  if (!run.js.includes('?"unknown_family":')) {
    run.log('SKIP', RESUME_MODEL_NAME, 'not present in this Claude Code version');
  } else if (/![\w$]+\?"unknown_family":/.test(run.js)) {
    run.applyOnce(
      RESUME_MODEL_NAME,
      /!([\w$]+)\?"unknown_family":!([\w$]+)\(([\w$]+)\)&&!([\w$]+)\(\3\)\?"not_allowed":([\w$]+)\(\3\)\?"retired":void 0;/,
      (_m, condition, allowed, model, custom, retired) => `!(${condition}||${RESUME_MODEL_MARKER}${custom}(${model}))?"unknown_family":!${allowed}(${model})&&!${custom}(${model})?"not_allowed":${retired}(${model})?"retired":void 0;`,
      { marker: RESUME_MODEL_MARKER, required: true }
    );
  } else {
    run.applyOnce(
      RESUME_MODEL_NAME,
      // Free-form middle terms, because 2.1.301 adds a guarded family check.
      /!\(([\w$]+)\.has\(([\w$]+)\(([\w$]+)\)\)((?:\|\|[^?;]+?)?)\|\|([\w$]+)\(\3\)===([\w$]+)\)\?"unknown_family":!([\w$]+)\(\3\)&&!([\w$]+)\(\3\)\?"not_allowed":([\w$]+)\(\3\)\?"retired":void 0;/,
      (_m, ...captured) => {
        const [r, Eo, a, middle, dd, o, Ek, vc, ypr] = run.groups(...captured.slice(0, 9));
        return `!(${r}.has(${Eo}(${a}))${middle}||${dd}(${a})===${o}||${RESUME_MODEL_MARKER}${vc}(${a}))?"unknown_family":!${Ek}(${a})&&!${vc}(${a})?"not_allowed":${ypr}(${a})?"retired":void 0;`;
      },
      { marker: RESUME_MODEL_MARKER, required: false }
    );
  }
}

function patchAliasResolver(run: PatchRun, aliases: string[]): void {
  const missing = aliases.filter(alias => !new RegExp('case' + escapeRegExp(JSON.stringify(alias)) + ':return').test(run.js));
  const cases = missing.map(alias => 'case' + JSON.stringify(alias) + ':return ' + JSON.stringify(alias) + ';').join('');
  if (aliases.length === 0) {
    run.log('SKIP', 'PATCH 6: alias resolver switch', 'no aliases configured');
    return;
  }
  run.applyOnce(
    'PATCH 6: alias resolver switch',
    /(case"best":\{[^{}]*\})/,
    (m) => m + cases,
    { required: true, noopIsSkip: true }
  );
}

function patchAgentModelDescription(run: PatchRun, models: PatchModelIndex): void {
  const safe = (s: string) => String(s).replace(/`/g, "'").replace(/\$\{/g, '(');
  const listing = [...new Set(models.agentIdentities)].map(identity => {
    const display = shortDisplayName(models.displayByIdentity[identity]);
    return display && display.toLowerCase() !== identity ? safe(identity) + ' = ' + safe(display) : safe(identity);
  }).join('; ');
  run.applyOnce(
    'PATCH 4: Agent tool model description',
    /(describe\(`Optional model override for this agent[^`]*?)(`)/,
    (_m, ...captured) => {
      const [body, close] = run.groups(captured[0], captured[1]);
      return body.includes('Additional custom models')
        ? body + close
        : body + ' Additional custom models: ' + listing + '.' + close;
    },
    { required: false, noopIsSkip: true }
  );
}

function patchContextSupport(run: PatchRun, models: PatchModelIndex): void {
  const CONTEXT_MARKER = PATCH_COMMENT_START + 'ccpatch:ctx' + PATCH_COMMENT_END;
  if (Object.keys(models.contextByKey).length || run.js.includes(CONTEXT_MARKER)) {
    const contextWindow = applyNativeContextWindow(run.js, models.contextByKey);
    run.js = contextWindow.content;
    run.report.push(contextWindow.result);
    run.requireSite(contextWindow.result);
  }

  if (
    Object.keys(models.contextModesByKey).length > 0
    || models.contextSelectionIds.length > 0
    || run.js.includes(PATCH_COMMENT_START + 'ccpatch:context-mode-picker' + PATCH_COMMENT_END)
  ) {
    const picker = applyNativeContextPicker(run.js, models.contextModesByKey, models.aliasToId, models.contextSelectionIds);
    run.js = picker.content;
    run.report.push(picker.result);
    run.requireSite(picker.result);
  }
}

function patchModelKnowledge(run: PatchRun, config: PatchScriptModelConfig): void {
  const modelKnowledge = applyNativeModelKnowledge(run.js, config);
  run.js = modelKnowledge.content;
  if (modelKnowledge.result.status !== 'SKIP') run.report.push(modelKnowledge.result);
  run.requireSite(modelKnowledge.result);
}

function capabilityVerdicts(models: PatchModelIndex, capability: EffortCapability): Record<string, boolean> {
  return Object.fromEntries(
    [...models.configuredCapabilityKeys].map(key => {
      const effort = models.effortByKey[key];
      const grants = effort !== undefined && (
        capability === 'effort'
        || effort.levels.includes(capability === 'xhigh_effort' ? 'xhigh' : 'max')
      );
      return [key, grants];
    }),
  );
}

function patchEffortCapabilitySite(
  run: PatchRun,
  models: PatchModelIndex,
  capability: EffortCapability,
  name: string,
  anchor: RegExp,
): void {
  const marker = PATCH_COMMENT_START + 'ccpatch:' + capability.replace('_', '-') + PATCH_COMMENT_END;
  const snippet = (arg: string) =>
    marker
    + 'var _ccv=Object.assign(Object.create(null),' + JSON.stringify(capabilityVerdicts(models, capability))
    + ')[String(' + arg + '||"").trim().toLowerCase()];'
    + 'if(_ccv!==void 0)return _ccv;';

  if (run.js.includes(marker)) {
    run.applyOnce(
      name + ' (refresh)',
      new RegExp(
        escapeRegExp(marker)
        + 'var _ccv=Object\\.assign\\(Object\\.create\\(null\\),\\{[^{}]*\\}\\)'
        + '\\[String\\(([\\w$]+)\\|\\|""\\)\\.trim\\(\\)\\.toLowerCase\\(\\)\\];'
        + 'if\\(_ccv!==void 0\\)return _ccv;',
      ),
      (_m, arg) => snippet(run.groups(arg).join('')),
      { required: true, noopIsSkip: true },
    );
    return;
  }

  run.applyOnce(
    name,
    anchor,
    (match, ...captured) => {
      const [head, arg] = run.groups(captured[0], captured[1]);
      return head + snippet(arg) + match.slice(head.length);
    },
    { required: true },
  );
}

function patchEffortCapabilities(run: PatchRun, models: PatchModelIndex): void {
  if (!Object.keys(models.effortByKey).length && !run.js.includes(PATCH_COMMENT_START + 'ccpatch:effort' + PATCH_COMMENT_END)) return;
  patchEffortCapabilitySite(
    run, models, 'effort', 'PATCH 8a: effort capability',
    /(function [\w$]+\(([\w$]+)\)\{(?:let ([\w$]+)=[\w$]+\(\2\);if\([\w$]+\(\3\)\)return!1;|if\([\w$]+\(\2\)\)return!1;))(let [\w$]+=[\w$]+\((?:\2|\3),"effort"\);)/,
  );
  patchEffortCapabilitySite(
    run, models, 'xhigh_effort', 'PATCH 8b: xhigh effort capability',
    /(function [\w$]+\(([\w$]+)\)\{if\([\w$]+\(\2\)\)return!1;)(let [\w$]+=[\w$]+\(\2,"xhigh_effort"\);)/,
  );
  patchEffortCapabilitySite(
    run, models, 'max_effort', 'PATCH 8c: max effort capability',
    /(function [\w$]+\(([\w$]+)\)\{if\([\w$]+\(\2\)\)return!1;)(let [\w$]+=[\w$]+\(\2,"max_effort"\);)/,
  );
}

function patchDefaultEffort(run: PatchRun, models: PatchModelIndex): void {
  const DEFAULT_EFFORT_MARKER = PATCH_COMMENT_START + 'ccpatch:default-effort' + PATCH_COMMENT_END;
  if (!Object.keys(models.effortByKey).length && !run.js.includes(DEFAULT_EFFORT_MARKER)) return;
  const defaults = Object.fromEntries(
    Object.entries(models.effortByKey).map(([key, effort]) => [key, effort.defaultLevel]),
  );
  const snippet = (arg: string) =>
    DEFAULT_EFFORT_MARKER
    + 'var _cce=Object.assign(Object.create(null),' + JSON.stringify(defaults)
    + ')[String(' + arg + '||"").trim().toLowerCase()];'
    + 'if(_cce!==void 0)return _cce;';

  if (run.js.includes(DEFAULT_EFFORT_MARKER)) {
    run.applyOnce(
      'PATCH 9: default effort (refresh)',
      /\/\*ccpatch:default-effort\*\/var _cce=Object\.assign\(Object\.create\(null\),\{[^{}]*\}\)\[String\(([\w$]+)\|\|""\)\.trim\(\)\.toLowerCase\(\)\];if\(_cce!==void 0\)return _cce;/,
      (_m, arg) => snippet(run.groups(arg).join('')),
      { required: true, noopIsSkip: true },
    );
    return;
  }
  run.applyOnce(
    'PATCH 9: default effort',
    /(function [\w$]+\(([\w$]+)\)\{)(return [\w$]+\([\w$]+\(\2\)\)\?\.default_effort\?\?"high"\})/,
    (_m, ...captured) => {
      const [head, arg, body] = run.groups(captured[0], captured[1], captured[2]);
      return head + snippet(arg) + body;
    },
    { required: true },
  );
}

function patchExplicitProviderEffort(run: PatchRun, models: PatchModelIndex): void {
  const explicitEffort = applyExplicitProviderEffort(run.js, [...models.explicitProviderEffortKeys], models.providerOnlyEffortByKey);
  if (explicitEffort.result.status !== 'SKIP' || explicitEffort.result.extra) run.report.push(explicitEffort.result);
  if (explicitEffort.result.status === 'FAIL') {
    run.fail('leverframe patch: required patch failed: ' + (explicitEffort.result.extra ?? explicitEffort.result.name));
  }
  run.js = explicitEffort.content;
}

function patchModelPickers(run: PatchRun, models: PatchModelIndex, config: PatchScriptModelConfig, routingModelId: string | undefined): void {
  const picker = applyConfiguredModelPicker(run.js, {
    identities: models.identities, aliases: models.aliasToId, displays: models.displayByIdentity, models: config, routingModelId,
  });
  run.js = picker.content;
  run.report.push(...picker.results);
}

export function applyLeverframePatches(source: string, config: PatchScriptModelConfig): ApplyPatchesOutcome {
  const prepared = prepareRoutingPatch(source, config);
  if (prepared.done) return { content: prepared.content, results: prepared.results };
  const run = new PatchRun(prepared.content, prepared.results);
  const models = indexPatchModels(prepared.config, message => run.fail(message));

  patchAliasLists(run, models);
  patchResumeModelFamily(run);
  patchAliasResolver(run, Object.keys(models.aliasToId));
  patchModelPickers(run, models, prepared.config, prepared.routingModelId);
  patchAgentModelDescription(run, models);
  patchContextSupport(run, models);
  patchModelKnowledge(run, prepared.config);
  patchEffortCapabilities(run, models);
  patchDefaultEffort(run, models);
  patchExplicitProviderEffort(run, models);

  const routingNotice = applyRoutingNoticeTransform(run.js, prepared.config);
  run.js = routingNotice.content;
  run.report.push(...routingNotice.results);
  return { content: run.js, results: run.report };
}
