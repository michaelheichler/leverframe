import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { applyExplicitProviderEffort } from '../src/patch-transforms-explicit-effort.js';

const CLAUDE_EFFORT_SOURCE = [
  'function sy(e,n,{turnEffort:r,hookEffortValue:a,carriedEffort:f=F(dZ(e))}={}){if(!ev(e))return;let d=dZ(e),c=pe(d)!==null;if(a!==void 0){let _=typeof a==="number"&&c?v$(a):a;return Cwn(_,d)}if(UT(d))return Cwn("medium",d);let g=_1e()?.effort??rE();if(g===null&&!c)return;let S=xwn(e,f),h=g??(g===null?S:void 0)??r??n??S;if(typeof h==="number"&&c)h=v$(h);return Cwn(h,d)}',
  'function Yxt(e,n,r,g,h){if(!ev(h)){delete n.effort;return}if(e!==void 0&&e===_1e()?.effort)delete n.effort;if("effort"in n)return;if(e===void 0)g.push(M7);else if(typeof e==="string")n.effort=e,g.push(M7)}',
  'function eDs(e,n,r){if(!e||"task_budget"in n||!Sb())return;if(n.task_budget={type:"tokens",total:e.total,...e.remaining!==void 0&&{remaining:e.remaining}},!r.includes(Cvn))r.push(Cvn)}',
  'function tDs(e,n,r,g){if(!e||"format"in n||!g1o(g)||TGe(dZ(g)))return!1;if(n.format=e,!r.includes(E4))r.push(E4);return!0}',
].join('');

const GO_ALIAS = 'deepseek-v4-flash';
const GO_ID = 'leverframe:opencode-go:deepseek-v4.1-flash';

function serializedEffort(model: string, turnEffort?: string, proxyUrl = 'http://127.0.0.1:3401') {
  const { content } = applyExplicitProviderEffort(CLAUDE_EFFORT_SOURCE, [GO_ALIAS, GO_ID]);
  return runInNewContext(
    content + ';const output = {}; Yxt(sy(model, "high", {turnEffort}), output, null, [], model); output;',
    {
      model, turnEffort, process: { env: { LEVERFRAME_CONTEXT_SELECTION_BASE_URL: proxyUrl } },
      ev: (candidate: string) => candidate === 'claude-opus',
      dZ: (candidate: string) => candidate,
      F: () => 'high',
      pe: () => null,
      UT: () => false,
      _1e: () => undefined,
      rE: () => undefined,
      xwn: (_model: string, effort: string) => effort,
      Cwn: (effort: string) => effort,
      M7: 'fixture-effort-beta',
    },
  ) as { effort?: string };
}

// Principle: Use a parameterized test for several inputs.
it.each([GO_ALIAS, GO_ID])('serializes the explicit turn effort for %s despite the unavailable native selector', model => {
  expect(serializedEffort(model, 'low')).toEqual({ effort: 'low' });
});

// Principle: Feed input, check the return value.
it('leaves the provider effort unset when the session has a default but the turn supplies none', () => {
  expect(serializedEffort(GO_ALIAS)).toEqual({});
});

// Principle: Feed input, check the return value.
it('keeps dropping explicit effort for an unconfigured model without native effort controls', () => {
  expect(serializedEffort('unconfigured-external', 'low')).toEqual({});
});

// Principle: Feed input, check the return value.
it('keeps dropping sparse effort outside a ClaudePlus proxy session', () => {
  expect(serializedEffort(GO_ALIAS, 'low', '')).toEqual({});
});

// Principle: Feed input, check the return value.
it('keeps the existing native effort behavior for a Claude model', () => {
  expect(serializedEffort('claude-opus', 'medium')).toEqual({ effort: 'medium' });
});

// Principle: Feed input, check the return value.
it('keeps the native patch byte-identical when reapplying a production-sized model catalog', () => {
  const modelIds = Array.from({ length: 120 }, (_, index) => `leverframe:fixture-provider:fixture-model-${index}`);
  const first = applyExplicitProviderEffort(CLAUDE_EFFORT_SOURCE, modelIds);

  const reapplied = applyExplicitProviderEffort(first.content, modelIds);

  expect(first.result.status).toBe('OK');
  expect(reapplied.result.status).toBe('SKIP');
  expect(reapplied.content).toBe(first.content);
});

const MISSING_ANCHOR_CASES = [
  { outcome: 'fails', providerModelIds: ['gx'], status: 'FAIL' },
  { outcome: 'skips', providerModelIds: [], status: 'SKIP' },
];

// Principle: It applies only to code that changes no global or internal state, so the return value is the only thing to check.
it.each(MISSING_ANCHOR_CASES)('$outcome on missing anchors when $providerModelIds.length configured models need provider effort', ({ providerModelIds, status }) => {
  const source = 'var x=1;';

  const { content, result } = applyExplicitProviderEffort(source, providerModelIds);

  expect({ content, name: result.name, status: result.status })
    .toEqual({ content: source, name: 'PATCH 13: explicit provider effort', status });
});

// Principle: Resistance to refactoring is not negotiable, because a test that fails on every refactor trains the team to ignore failures.
it('patches identically when the provider-only level map is empty', () => {
  expect(applyExplicitProviderEffort(CLAUDE_EFFORT_SOURCE, [GO_ALIAS, GO_ID], {}).content)
    .toBe(applyExplicitProviderEffort(CLAUDE_EFFORT_SOURCE, [GO_ALIAS, GO_ID]).content);
});
