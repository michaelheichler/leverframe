import type { PatchSiteResult } from './patch-transforms.js';

const RESOLVER = /function [\w$]+\((?<model>[\w$]+),[\w$]+,\{turnEffort:(?<effort>[\w$]+),hookEffortValue:[\w$]+,carriedEffort:[\w$]+=[\w$]+\((?<normalize>[\w$]+)\(\k<model>\)\)\}=\{\}\)\{/g;
const SERIALIZER = /function [\w$]+\((?<effort>[\w$]+),(?<output>[\w$]+),[\w$]+,[\w$]+,(?<model>[\w$]+)\)\{(?=(?:\/\*ccpatch:explicit-provider-effort-wire\*\/[\s\S]*?\/\*ccpatch:explicit-provider-effort-wire:end\*\/)?if\(![\w$]+\(\k<model>\)\)\{delete \k<output>\.effort;return\}[^{}]{0,350}"effort"in \k<output>)/g;
const FORMAT_NORMALIZER = /function [\w$]+\([\w$]+,[\w$]+,[\w$]+,(?<model>[\w$]+)\)\{if\(![\w$]+\|\|"format"in [\w$]+\|\|![\w$]+\(\k<model>\)\|\|[\w$]+\((?<normalize>[\w$]+)\(\k<model>\)\)\)return!1;/g;
const NAME = 'PATCH 13: explicit provider effort';
const PROXY_SESSION = 'typeof process==="object"&&process.env.LEVERFRAME_CONTEXT_SELECTION_BASE_URL';

export type ProviderOnlyLevelsByModel = Readonly<Record<string, readonly string[]>>;

function mark(site: 'resolver' | 'wire', end = false): string {
  return '/*ccpatch:explicit-provider-effort-' + site + (end ? ':end' : '') + '*/';
}

function scriptLiteral(value: unknown): string {
  return JSON.stringify(value).replaceAll('/', '\\u002f');
}

function modelKey(normalize: string, model: string): string {
  return 'String(' + normalize + '(' + model + ')).trim().toLowerCase()';
}

function providerOnlyTurnEffort(levelsByModel: ProviderOnlyLevelsByModel, normalize: string, model: string, effort: string): string {
  const models = Object.keys(levelsByModel).sort();
  if (models.length === 0) return '';
  const levels = scriptLiteral(Object.fromEntries(models.map(key => [key, levelsByModel[key]])));
  return 'if(' + PROXY_SESSION + '&&typeof ' + effort + '==="string"&&(Object.assign(Object.create(null),' + levels
    + ')[' + modelKey(normalize, model) + ']||[]).includes(' + effort + '))return ' + effort + ';';
}

export function applyExplicitProviderEffort(
  source: string,
  providerModelIds: readonly string[],
  providerOnlyLevelsByModel: ProviderOnlyLevelsByModel = {},
): { content: string; result: PatchSiteResult } {
  const outcome = (content: string, status: PatchSiteResult['status'], extra?: string) =>
    ({ content, result: { name: NAME, status, ...(extra ? { extra } : {}) } });
  const marked = source.includes('/*ccpatch:explicit-provider-effort-');
  const configured = providerModelIds.length > 0 || Object.keys(providerOnlyLevelsByModel).length > 0;
  if (!configured && !marked) return outcome(source, 'SKIP');

  const resolver = [...source.matchAll(RESOLVER)];
  const serializer = [...source.matchAll(SERIALIZER)];
  if ((resolver.length === 0 || serializer.length === 0) && !marked) {
    return outcome(source, 'FAIL', 'Explicit provider effort anchors unavailable for this Claude version');
  }
  const resolve = resolver[0];
  const wire = serializer[0];
  const wireAt = wire && wire.index + wire[0].length;
  const wireEnd = wireAt !== undefined && source.startsWith(mark('wire'), wireAt)
    ? source.indexOf(mark('wire', true), wireAt + mark('wire').length) : -1;
  const nativeWire = wireEnd < 0 ? wireAt : wireEnd + mark('wire', true).length;
  const normalization = nativeWire === undefined ? undefined
    : [...source.slice(nativeWire, nativeWire + 1700).matchAll(FORMAT_NORMALIZER)];
  if (resolver.length !== 1 || serializer.length !== 1 || normalization?.length !== 1 || !resolve?.groups || !wire?.groups) {
    return outcome(source, 'FAIL', 'Explicit provider effort bindings are missing or ambiguous');
  }
  const normalizer = normalization[0]!.groups!['normalize']!;
  const known = scriptLiteral([...new Set(providerModelIds)].sort());
  const condition = (normalize: string, model: string) => PROXY_SESSION + '&&' + known + '.includes(' + modelKey(normalize, model) + ')';
  const r = resolve.groups;
  const w = wire.groups;
  const edits = [
    { at: resolve.index + resolve[0].length, site: 'resolver' as const,
      code: 'if(' + condition(r['normalize']!, r['model']!) + ')return typeof ' + r['effort'] + '==="string"?' + r['effort'] + ':void 0;'
        + providerOnlyTurnEffort(providerOnlyLevelsByModel, r['normalize']!, r['model']!, r['effort']!) },
    { at: wire.index + wire[0].length, site: 'wire' as const,
      code: 'if(' + condition(normalizer, w['model']!) + '){if(typeof ' + w['effort'] + '==="string")'
        + w['output'] + '.effort=' + w['effort'] + ';else delete ' + w['output'] + '.effort;return}' },
  ].sort((a, b) => b.at - a.at);

  let content = source;
  for (const { at, site, code } of edits) {
    const start = mark(site);
    const end = mark(site, true);
    let after = at;
    if (marked) {
      const close = content.indexOf(end, at + start.length);
      if (!content.startsWith(start, at) || close < at || content.indexOf(start) !== at
        || content.indexOf(start, at + start.length) !== -1 || content.indexOf(end) !== close
        || content.indexOf(end, close + end.length) !== -1) {
        return outcome(source, 'FAIL', 'Explicit provider effort markers are incomplete or ambiguous');
      }
      after = close + end.length;
    }
    content = content.slice(0, at) + start + code + end + content.slice(after);
  }
  return outcome(content, content === source ? 'SKIP' : 'OK', content === source ? 'already integrated' : undefined);
}
