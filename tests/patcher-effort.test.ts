import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { applyLeverframePatches, PatchApplyError } from '../src/patch-transforms.js';

const CLAUDE_FIXTURE = [
  '.enum(["sonnet","opus","haiku","fable"]).optional().describe(`Optional model override for this agent. Defaults to inherit.`)',
  'var KNOWN=["sonnet","opus","haiku","fable","opusplan"];',
  'function rz(x){switch(x){case"best":{return "opus"}default:return null}}',
  'function opts(e,t,r){let n=cur(),o=(n==="opus")?[n,r]:[r];for(let i of o)Dlh(e,i,t);return e}',
  'function RS(e,t){let r=FAc();if(r!==void 0)return r;if(EHi(e,t))return Dve;return $Ac(e,t)}',
  'function OI(e){if(SNr(e))return!1;let t=Ede(e,"effort");if(t!==void 0)return t;return!1}',
  'function IXe(e){if(SNr(e))return!1;let t=Ede(e,"xhigh_effort");if(t!==void 0)return t;return!1}',
  'function eqe(e){if(SNr(e))return!1;let t=Ede(e,"max_effort");if(t!==void 0)return t;return!1}',
  'function ait(e){return ww(lo(e))?.default_effort??"high"}',
].join('\n');

const EXPLICIT_EFFORT_ANCHORS = [
  'function sy(e,n,{turnEffort:r,hookEffortValue:a,carriedEffort:f=F(dZ(e))}={}){if(!ev(e))return;let d=dZ(e),c=pe(d)!==null;if(a!==void 0){let _=typeof a==="number"&&c?v$(a):a;return Cwn(_,d)}if(UT(d))return Cwn("medium",d);let g=_1e()?.effort??rE();if(g===null&&!c)return;let S=xwn(e,f),h=g??(g===null?S:void 0)??r??n??S;if(typeof h==="number"&&c)h=v$(h);return Cwn(h,d)}',
  'function Yxt(e,n,r,g,h){if(!ev(h)){delete n.effort;return}if(e!==void 0&&e===_1e()?.effort)delete n.effort;if("effort"in n)return;if(e===void 0)g.push(M7);else if(typeof e==="string")n.effort=e,g.push(M7)}',
  'function eDs(e,n,r){if(!e||"task_budget"in n||!Sb())return;if(n.task_budget={type:"tokens",total:e.total,...e.remaining!==void 0&&{remaining:e.remaining}},!r.includes(Cvn))r.push(Cvn)}',
  'function tDs(e,n,r,g){if(!e||"format"in n||!g1o(g)||TGe(dZ(g)))return!1;if(n.format=e,!r.includes(E4))r.push(E4);return!0}',
];

function withExplicitEffortAnchors(): string {
  return [CLAUDE_FIXTURE, ...EXPLICIT_EFFORT_ANCHORS].join('\n');
}

function embeddedProviderEffortIds(source: string): string[] {
  const encoded = /LEVERFRAME_CONTEXT_SELECTION_BASE_URL&&(\[.*?\])\.includes\(/.exec(source)?.[1];
  expect(encoded).toBeDefined();
  return JSON.parse(encoded ?? '[]') as string[];
}

function runPatchScript(
  config: Parameters<typeof applyLeverframePatches>[1],
  source = CLAUDE_FIXTURE,
): string {
  return applyLeverframePatches(source, config).content;
}

type CapabilityFunctionName = 'OI' | 'IXe' | 'eqe';

function executeCapability(
  source: string,
  functionName: CapabilityFunctionName,
  modelId: string,
  nativeFallback: boolean,
  denied = false,
): boolean {
  const declaration = source.split('\n').find(line => line.startsWith(`function ${functionName}(`));
  expect(declaration).toBeDefined();
  const capability = Function(
    'SNr',
    'Ede',
    `${declaration};return ${functionName};`,
  )(
    () => denied,
    () => (nativeFallback ? true : undefined),
  ) as (id: string) => boolean;
  return capability(modelId);
}

function executeDefaultEffort(source: string, modelId: string, nativeDefault: string): string {
  const declaration = source.split('\n').find(line => line.startsWith('function ait('));
  expect(declaration).toBeDefined();
  const defaultEffort = Function(
    'lo',
    'ww',
    `${declaration};return ait;`,
  )(
    (id: string) => id,
    () => ({ default_effort: nativeDefault }),
  ) as (id: string) => string;
  return defaultEffort(modelId);
}

const CAPABILITY_GATES: Array<{ name: string; functionName: CapabilityFunctionName }> = [
  { name: 'base effort', functionName: 'OI' },
  { name: 'xhigh effort', functionName: 'IXe' },
  { name: 'max effort', functionName: 'eqe' },
];

const capabilityConfig = {
  'leverframe:openai:gpt-5.5': {
    alias: 'standard',
    effort: { levels: ['low', 'medium', 'high'], defaultLevel: 'high' },
  },
  'leverframe:openai-oauth:gpt-5.6-sol': {
    alias: 'extended',
    effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'], defaultLevel: 'medium' },
  },
  'leverframe:openai:no-effort': {
    alias: 'disabled',
  },
};

function runCapabilityPatch(): string {
  return runPatchScript(capabilityConfig);
}

describe('PATCH 8/9 effort capability gates', () => {
  it.each(CAPABILITY_GATES)('grants configured $name to the extended (GPT-5.6) identity, bare and [1m]', ({ functionName }) => {
    const out = runCapabilityPatch();
    expect(executeCapability(out, functionName, 'extended', false)).toBe(true);
    expect(executeCapability(out, functionName, 'extended[1m]', false)).toBe(true);
  });

  it('grants base effort but denies xhigh/max for the standard identity', () => {
    const out = runCapabilityPatch();
    expect(executeCapability(out, 'OI', 'standard', false)).toBe(true);
    expect(executeCapability(out, 'IXe', 'standard', true)).toBe(false);
    expect(executeCapability(out, 'eqe', 'standard', true)).toBe(false);
  });

  it.each(CAPABILITY_GATES)('denies $name for a configured model with no effort ladder', ({ functionName }) => {
    const out = runCapabilityPatch();
    expect(executeCapability(out, functionName, 'disabled', true)).toBe(false);
    expect(executeCapability(out, functionName, 'leverframe:openai:no-effort', true)).toBe(false);
    expect(executeCapability(out, functionName, 'leverframe:openai:no-effort[1m]', true)).toBe(false);
  });

  it.each(CAPABILITY_GATES)('falls through to the native/provider check only for an unconfigured $name identity', ({ functionName }) => {
    const out = runCapabilityPatch();
    expect(executeCapability(out, functionName, 'unconfigured-model', false)).toBe(false);
    expect(executeCapability(out, functionName, 'unconfigured-model', true)).toBe(true);
  });

  it.each(CAPABILITY_GATES)('keeps the native denylist ahead of a configured $name verdict', ({ functionName }) => {
    const out = runCapabilityPatch();
    expect(executeCapability(out, functionName, 'extended', false, true)).toBe(false);
  });

  it.each(['constructor', 'toString', '__proto__'])(
    'treats prototype-name identity %s as unconfigured (Object.create(null) safety)',
    modelId => {
      const out = runCapabilityPatch();
      for (const { functionName } of CAPABILITY_GATES) {
        expect(executeCapability(out, functionName, modelId, false)).toBe(false);
        expect(executeCapability(out, functionName, modelId, true)).toBe(true);
      }
      expect(executeDefaultEffort(out, modelId, 'medium')).toBe('medium');
    },
  );
});

describe('PATCH 9 default effort for configured identities', () => {
  it.each(['extended', 'extended[1m]', 'leverframe:openai-oauth:gpt-5.6-sol', 'leverframe:openai-oauth:gpt-5.6-sol[1m]'])(
    'uses the provider-reported medium default for configured key %s',
    modelId => {
      expect(executeDefaultEffort(runCapabilityPatch(), modelId, 'low')).toBe('medium');
    },
  );

  it('falls through to the native default for an unconfigured identity', () => {
    expect(executeDefaultEffort(runCapabilityPatch(), 'unconfigured-model', 'medium')).toBe('medium');
  });
});

describe('PATCH 8/9 ladder validation and PATCH 13 routing', () => {
  it('rejects a custom alias that shadows a reserved built-in identity', () => {
    expect(() => applyLeverframePatches(CLAUDE_FIXTURE, {
      'leverframe:openai:model': { alias: 'opus' },
    })).toThrow(/reserved alias/);
  });

  const unrepresentableLadders = [
    { levels: ['low', 'high'], defaultLevel: 'high' },
    { levels: ['low', 'medium', 'high'], defaultLevel: 'max' },
    { levels: ['low', 'high', 'max'] },
  ];

  // Principle: Use the framework's parameterization, or `subTest` in unittest, so each case reports on its own.
  it.each(unrepresentableLadders)('withholds controls for an unrepresentable ladder without rejecting the model', effort => {
    const out = runPatchScript({
      ...capabilityConfig,
      'leverframe:provider:reasoning-model': { alias: 'scout', effort },
    }, withExplicitEffortAnchors());
    expect(executeCapability(out, 'OI', 'scout', true)).toBe(false);
    expect(executeCapability(out, 'eqe', 'scout', true)).toBe(false);
  });

  // Principle: The test compares output that carries more detail than the behavior needs, so any change to that detail breaks it.
  it('aborts publication when a provider-effort model meets a Claude build without PATCH 13 anchors', () => {
    let caught: unknown;
    try {
      applyLeverframePatches(CLAUDE_FIXTURE, {
        'leverframe:provider:m': { alias: 'scout', effort: { levels: ['minimal', 'low'], defaultLevel: 'low' } },
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PatchApplyError);
    expect((caught as PatchApplyError).results).toContainEqual(
      expect.objectContaining({ name: 'PATCH 13: explicit provider effort', status: 'FAIL' }),
    );
  });

  // Principle: Resistance to refactoring is not negotiable, because a test that fails on every refactor trains the team to ignore failures.
  it('keeps native controls for a mixed ladder', () => {
    const out = runPatchScript({
      ...capabilityConfig,
      'leverframe:openai:gpt': { alias: 'gx', effort: { levels: ['minimal', 'low', 'medium', 'high'], defaultLevel: 'low' } },
    }, withExplicitEffortAnchors());
    expect({
      capability: executeCapability(out, 'OI', 'gx', false),
      providerEffortIds: embeddedProviderEffortIds(out),
      defaultEffort: executeDefaultEffort(out, 'gx', 'high'),
    }).toEqual({ capability: true, providerEffortIds: [], defaultEffort: 'low' });
  });
});

describe('PATCH 8/9 publication guards', () => {
  it('skips PATCH 8/9 entirely when no configured model declares an effort ladder', () => {
    const fresh = applyLeverframePatches(CLAUDE_FIXTURE, {
      'leverframe:openai:model': { alias: 'plain' },
    });
    expect(fresh.results.some(r => r.name.startsWith('PATCH 8') || r.name.startsWith('PATCH 9'))).toBe(false);
    expect(fresh.content).not.toContain('ccpatch:effort');
    expect(fresh.content).not.toContain('ccpatch:default-effort');
  });

  it('aborts publication when a required PATCH 8/9 anchor is missing from the binary', () => {
    const brokenFixture = CLAUDE_FIXTURE.split('\n').filter(line => !line.startsWith('function OI(')).join('\n');
    let caught: unknown;
    try {
      applyLeverframePatches(brokenFixture, capabilityConfig);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PatchApplyError);
    expect((caught as Error).message).toContain('required patch failed: PATCH 8a: effort capability');
    const results = (caught as PatchApplyError).results;
    expect(results.find(r => r.name === 'PATCH 8a: effort capability')).toEqual({
      status: 'FAIL',
      name: 'PATCH 8a: effort capability',
      extra: 'anchor not found',
    });
  });
});

describe('PATCH 8/9 refresh on re-run', () => {
  it('is idempotent when re-running the same effort-bearing patch', () => {
    const once = runCapabilityPatch();
    const rerun = applyLeverframePatches(once, capabilityConfig);
    expect(rerun.results.filter(r => r.name.startsWith('PATCH 8') || r.name.startsWith('PATCH 9')))
      .toEqual([
        { status: 'SKIP', name: 'PATCH 8a: effort capability (refresh)', extra: 'already patched' },
        { status: 'SKIP', name: 'PATCH 8b: xhigh effort capability (refresh)', extra: 'already patched' },
        { status: 'SKIP', name: 'PATCH 8c: max effort capability (refresh)', extra: 'already patched' },
        { status: 'SKIP', name: 'PATCH 9: default effort (refresh)', extra: 'already patched' },
      ]);
    expect(rerun.content).toBe(once);
  });

  it('refreshes the baked verdicts in place when the config removes an effort model', () => {
    const once = runCapabilityPatch();
    const { 'leverframe:openai-oauth:gpt-5.6-sol': _removed, ...withoutExtended } = capabilityConfig;
    const updated = applyLeverframePatches(once, withoutExtended).content;
    expect(executeCapability(updated, 'IXe', 'extended', true)).toBe(true);
    expect(executeCapability(updated, 'OI', 'standard', false)).toBe(true);
  });

  it('does not grant effort capabilities the supplier ladder does not declare', () => {
    const out = runPatchScript({
      'leverframe:openai:reasoning-model': {
        effort: { levels: ['low', 'medium', 'high'], defaultLevel: 'high' },
      },
    });
    const xhighVerdicts = out.match(
      /\/\*ccpatch:xhigh-effort\*\/var _ccv=Object\.assign\(Object\.create\(null\),(\{[^{}]*\})\)/,
    )?.[1];
    const maxVerdicts = out.match(
      /\/\*ccpatch:max-effort\*\/var _ccv=Object\.assign\(Object\.create\(null\),(\{[^{}]*\})\)/,
    )?.[1];
    expect(JSON.parse(xhighVerdicts!)).toEqual({
      'leverframe:openai:reasoning-model': false,
      'leverframe:openai:reasoning-model[default]': false,
      'leverframe:openai:reasoning-model[maximum]': false,
      'leverframe:openai:reasoning-model[1m]': false,
    });
    expect(JSON.parse(maxVerdicts!)).toEqual({
      'leverframe:openai:reasoning-model': false,
      'leverframe:openai:reasoning-model[default]': false,
      'leverframe:openai:reasoning-model[maximum]': false,
      'leverframe:openai:reasoning-model[1m]': false,
    });
  });
});

function normalizedEffortConfig() {
  return {
    'leverframe:openai-oauth:gpt-5.6-sol': {
      alias: 'extended',
      effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'], defaultLevel: 'medium' },
    },
  };
}

describe('PATCH 8a effort capability on a normalized model identity', () => {
  it('preserves the native effort guard when the model identity is normalized in Claude 2.1.325', () => {
    const source = CLAUDE_FIXTURE.replace(
      'if(SNr(e))return!1;let t=Ede(e,"effort");',
      'let n=norm(e);if(SNr(n))return!1;let t=Ede(n,"effort");',
    );
    const patched = runPatchScript(normalizedEffortConfig(), source);
    const declaration = patched.split('\n').find(line => line.startsWith('function OI('));
    const capability = Function('norm', 'SNr', 'Ede', `${declaration};return OI;`)(
      (id: string) => id.replace(/\[1m\]$/, ''),
      (id: string) => id === 'blocked',
      (id: string) => id === 'native',
    ) as (id: string) => boolean;
    expect(capability('extended[1m]')).toBe(true);
    expect(capability('blocked[1m]')).toBe(false);
    expect(capability('native[1m]')).toBe(true);
  });
});

const MIXED_LADDER_CONFIG = {
  'leverframe:openai:gpt': { alias: 'gx', effort: { levels: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], defaultLevel: 'low' } },
  'leverframe:provider:sparse': { alias: 'sp', effort: { levels: ['minimal', 'low'], defaultLevel: 'low' } },
};

const TURN_DECLARATIONS = ['OI', 'IXe', 'eqe', 'ait', 'sy', 'Yxt'];

interface EffortTurn {
  model: string;
  sessionEffort?: string | undefined;
  turnEffort?: string | undefined;
}

interface EffortTurnOutcome {
  serialized: { effort?: string };
  OI: boolean;
  IXe: boolean;
  eqe: boolean;
  ait: string;
}

function patchedTurnDeclarations(source: string): string {
  return source.split('\n')
    .filter(line => TURN_DECLARATIONS.some(name => line.startsWith(`function ${name}(`)))
    .join('\n');
}

function runEffortTurn({ model, sessionEffort, turnEffort }: EffortTurn): EffortTurnOutcome {
  const patched = runPatchScript(MIXED_LADDER_CONFIG, withExplicitEffortAnchors());
  return runInNewContext(
    `${patchedTurnDeclarations(patched)};var ev=OI;var F=ait;const serialized={};`
      + 'Yxt(sy(model,void 0,{turnEffort}),serialized,null,[],model);'
      + '({serialized,OI:OI(model),IXe:IXe(model),eqe:eqe(model),ait:ait(model)})',
    {
      model, turnEffort,
      process: { env: { LEVERFRAME_CONTEXT_SELECTION_BASE_URL: 'http://127.0.0.1:3401' } },
      SNr: () => false,
      Ede: () => undefined,
      lo: (id: string) => id,
      ww: () => ({ default_effort: 'high' }),
      dZ: (id: string) => id,
      pe: () => null,
      UT: () => false,
      _1e: () => (sessionEffort === undefined ? undefined : { effort: sessionEffort }),
      rE: () => undefined,
      xwn: (_model: string, effort: string) => effort,
      Cwn: (effort: string) => effort,
      M7: 'fixture-effort-beta',
    },
  ) as EffortTurnOutcome;
}

const MIXED_LADDER_PRECEDENCE: Array<[name: string, sessionEffort: string, turnEffort: string | undefined, effort: string]> = [
  ['keeps the native session effort for a mixed ladder', 'xhigh', undefined, 'xhigh'],
  ['keeps native precedence for a native turn level on a mixed ladder', 'xhigh', 'medium', 'xhigh'],
  ['forwards a provider-only turn level on a mixed ladder', 'xhigh', 'none', 'none'],
];

const PATCH_13_ONLY_TURNS = [
  { turnEffort: 'minimal', serialized: { effort: 'minimal' } },
  { turnEffort: undefined, serialized: {} },
];

describe('PATCH 8/9/13 effort on a mixed native and provider-only ladder', () => {
  // Principle: It applies only to code that changes no global or internal state, so the return value is the only thing to check.
  it('grants native effort controls and the configured default to a mixed ladder', () => {
    expect(runEffortTurn({ model: 'gx' })).toEqual({ serialized: { effort: 'low' }, OI: true, IXe: true, eqe: true, ait: 'low' });
  });

  // Principle: Use the framework's parameterization, or `subTest` in unittest, so each case reports on its own.
  it.each(MIXED_LADDER_PRECEDENCE)('%s', (_name, sessionEffort, turnEffort, effort) => {
    expect(runEffortTurn({ model: 'gx', sessionEffort, turnEffort }).serialized).toEqual({ effort });
  });

  // Principle: Use the framework's parameterization, or `subTest` in unittest, so each case reports on its own.
  it.each(PATCH_13_ONLY_TURNS)('keeps PATCH 13-only behaviour for a ladder without native projection (turn $turnEffort)', ({ turnEffort, serialized }) => {
    const { OI, serialized: actual } = runEffortTurn({ model: 'sp', turnEffort });
    expect({ OI, serialized: actual }).toEqual({ OI: false, serialized });
  });

  // Principle: The contract has to stay stable, so pinning it in a test is correct.
  it('reapplies a mixed-ladder patch byte-identically', () => {
    const once = runPatchScript(MIXED_LADDER_CONFIG, withExplicitEffortAnchors());
    expect(runPatchScript(MIXED_LADDER_CONFIG, once)).toBe(once);
  });
});
