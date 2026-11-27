import { ONE_M_CONTEXT_WINDOW } from './context-model-id.js';
import { projectNativeEffort, providerOnlyEffortLevels } from './patch-model-options.js';
import type { PatchScriptEffort, PatchScriptModelConfig, PatchScriptModelEntry } from './patch-transforms.js';

const RESERVED_MODEL_ALIASES = new Set(['sonnet', 'opus', 'haiku', 'fable', 'opusplan', 'best', 'default']);

export interface PatchContextModes {
  default: number;
  maximum?: number;
}

export interface PatchModelIndex {
  aliasToId: Record<string, string>;
  identities: string[];
  agentIdentities: string[];
  displayByIdentity: Record<string, string>;
  contextByKey: Record<string, number>;
  contextModesByKey: Record<string, PatchContextModes>;
  contextSelectionIds: string[];
  configuredCapabilityKeys: Set<string>;
  explicitProviderEffortKeys: Set<string>;
  providerOnlyEffortByKey: Record<string, string[]>;
  effortByKey: Record<string, PatchScriptEffort>;
}

type FailPatch = (message: string) => never;

function emptyRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function lowercaseKey(value: unknown): string {
  return String(value).trim().toLowerCase();
}

function capabilityKeys(value: string): string[] {
  const bare = lowercaseKey(value).replace(/(?:\[(?:default|maximum|1m)\])+$/i, '');
  return [bare, bare + '[default]', bare + '[maximum]', bare + '[1m]'];
}

function addContextWindowKeys(contextByKey: Record<string, number>, key: string, contextWindow: number): void {
  contextByKey[key] = contextWindow;
  contextByKey[key + '[default]'] = contextWindow;
  if (contextWindow >= ONE_M_CONTEXT_WINDOW) contextByKey[key + '[1m]'] = contextWindow;
}

function validateAlias(alias: string, requested: unknown, id: string, aliasOwners: Map<string, string>, fail: FailPatch): void {
  if (!/^[a-z0-9][a-z0-9._-]*(\[1m\])?$/.test(alias)) {
    fail('leverframe patch: alias "' + requested + '" is not a safe lowercase alias');
  }
  if (RESERVED_MODEL_ALIASES.has(alias.replace(/\[1m\]$/i, ''))) {
    fail('leverframe patch: reserved alias "' + alias + '" cannot be reassigned');
  }
  const existingOwner = aliasOwners.get(alias);
  if (existingOwner !== undefined) {
    fail('leverframe patch: duplicate alias "' + alias + '" for "' + existingOwner + '" and "' + id + '"');
  }
}

function indexIdentity(
  index: PatchModelIndex,
  aliasOwners: Map<string, string>,
  id: string,
  spec: PatchScriptModelEntry,
  fail: FailPatch,
): void {
  let identity = id;
  if (spec.alias !== undefined) {
    identity = lowercaseKey(spec.alias);
    validateAlias(identity, spec.alias, id, aliasOwners, fail);
    aliasOwners.set(identity, id);
    index.aliasToId[identity] = id;
  }
  index.identities.push(identity);
  if (spec.display) index.displayByIdentity[identity] = String(spec.display);
  if (spec.pickerOnly !== true) index.agentIdentities.push(identity);
}

function indexCapabilityKeys(index: PatchModelIndex, id: string, spec: PatchScriptModelEntry): void {
  const owners = spec.alias !== undefined ? [String(spec.alias), id] : [id];
  for (const owner of owners) {
    for (const key of capabilityKeys(owner)) index.configuredCapabilityKeys.add(key);
  }
}

function indexContextWindow(index: PatchModelIndex, id: string, spec: PatchScriptModelEntry, fail: FailPatch): void {
  const contextWindow = Number(spec.context);
  if (!Number.isInteger(contextWindow) || contextWindow <= 0) {
    fail('leverframe patch: context for "' + id + '" must be a positive integer, got ' + spec.context);
  }
  if (/\[1m\]/i.test(String(spec.alias ?? '')) || /\[1m\]/i.test(id)) {
    fail(
      'leverframe patch: "' + id + '" sets context but keeps the [1m] suffix: drop the suffix from both the id and the alias'
    );
  }
  if (spec.alias !== undefined) addContextWindowKeys(index.contextByKey, lowercaseKey(spec.alias), contextWindow);
  addContextWindowKeys(index.contextByKey, lowercaseKey(id), contextWindow);
}

function validatedContextModes(id: string, requested: PatchContextModes, fail: FailPatch): PatchContextModes {
  const defaultContext = Number(requested.default);
  const maximumContext = requested.maximum === undefined ? undefined : Number(requested.maximum);
  if (!Number.isSafeInteger(defaultContext) || defaultContext <= 0) {
    fail('leverframe patch: default context mode for "' + id + '" must be a positive integer, got ' + requested.default);
  }
  if (maximumContext !== undefined && (!Number.isSafeInteger(maximumContext) || maximumContext <= defaultContext)) {
    fail('leverframe patch: maximum context mode for "' + id + '" must be greater than the default context');
  }
  return maximumContext === undefined
    ? { default: defaultContext }
    : { default: defaultContext, maximum: maximumContext };
}

function indexContextModes(index: PatchModelIndex, id: string, spec: PatchScriptModelEntry, fail: FailPatch): void {
  const modes = validatedContextModes(id, spec.contextModes!, fail);
  const modeKeys = [lowercaseKey(id), ...(spec.alias === undefined ? [] : [lowercaseKey(spec.alias)])];
  for (const key of modeKeys) {
    index.contextModesByKey[key] = modes;
    addContextWindowKeys(index.contextByKey, key, modes.default);
    if (modes.maximum === undefined) continue;
    if (modes.maximum >= ONE_M_CONTEXT_WINDOW && modes.default < ONE_M_CONTEXT_WINDOW) {
      index.contextByKey[key + '[1m]'] = modes.maximum;
    }
    index.contextByKey[key + '[maximum]'] = modes.maximum;
  }
}

function indexEffort(index: PatchModelIndex, id: string, spec: PatchScriptModelEntry): void {
  const native = projectNativeEffort(spec.effort);
  const providerOnly = providerOnlyEffortLevels(spec.effort);
  const keys = [...(spec.alias === undefined ? [] : capabilityKeys(String(spec.alias))), ...capabilityKeys(id)];
  for (const key of keys) {
    if (native) index.effortByKey[key] = native;
    if (providerOnly.length === 0) continue;
    if (native) index.providerOnlyEffortByKey[key] = providerOnly;
    else index.explicitProviderEffortKeys.add(key);
  }
}

function emptyModelIndex(): PatchModelIndex {
  return {
    aliasToId: emptyRecord(),
    identities: [],
    agentIdentities: [],
    displayByIdentity: emptyRecord(),
    contextByKey: emptyRecord(),
    contextModesByKey: emptyRecord(),
    contextSelectionIds: [],
    configuredCapabilityKeys: new Set(),
    explicitProviderEffortKeys: new Set(),
    providerOnlyEffortByKey: emptyRecord(),
    effortByKey: emptyRecord(),
  };
}

export function indexPatchModels(config: PatchScriptModelConfig, fail: FailPatch): PatchModelIndex {
  const index = emptyModelIndex();
  const aliasOwners = new Map<string, string>();
  for (const [id, value] of Object.entries(config)) {
    const spec: PatchScriptModelEntry = value && typeof value === 'object' ? value : { alias: value as unknown as string };
    if (spec.contextSelection === true) {
      index.contextSelectionIds.push(id);
      if (spec.alias !== undefined) index.contextSelectionIds.push(lowercaseKey(spec.alias));
    }
    indexIdentity(index, aliasOwners, id, spec, fail);
    indexCapabilityKeys(index, id, spec);
    if (spec.context !== undefined) indexContextWindow(index, id, spec, fail);
    if (spec.contextModes !== undefined) indexContextModes(index, id, spec, fail);
    indexEffort(index, id, spec);
  }
  if (Object.keys(config).length === 0) fail('leverframe patch: MODEL_CONFIG is empty');
  return index;
}
