import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { applyRoutingNoticeTransform } from '../src/patch-transforms-routing-notice.js';
import {
  CLAUDE_AGENT_2_1_332,
  CLAUDE_AGENT_RESUME_2_1_332,
} from './fixtures/claude-agent-2.1.332.js';

const ATLAS_ID = 'leverframe:openai-chatgpt-plan:gpt-6.2-astra';
const config = {
  [ATLAS_ID]: {
    alias: 'atlas', display: 'Atlas',
    effort: { levels: ['low', 'medium', 'high', 'xhigh'], defaultLevel: 'high' },
  },
};
const moduleBoundary = '\n/*__LEVERFRAME_CLAUDE_MODULE_BOUNDARY__*/\n';
const fixture = CLAUDE_AGENT_RESUME_2_1_332 + moduleBoundary + CLAUDE_AGENT_2_1_332;

interface Definition {
  agentType: string;
  effort?: string;
}

interface ModelFacts {
  model: string;
}

interface Notice {
  type: string;
  notification: { text: string };
}

interface Row {
  description: string;
  model: string;
}

interface Runtime {
  pn(input: Record<string, unknown>): Promise<{
    row: Row;
    runner: { description: string; modelFacts: ModelFacts };
  }>;
  Ms(input: Record<string, unknown>): Promise<{
    row: Row;
    costControls?: { subagentEffort: string };
  }>;
}

function agentRuntime(source: string) {
  const notices: string[] = [];
  const runtime = runInNewContext(source + ';({pn,Ms})', {
    kTt: () => true,
    mss: () => undefined,
    $U: async ({ model }: { model: string }) => ({ model: model === 'atlas' ? ATLAS_ID : model }),
    Yor: ({ agentDefinition, effortState }: { agentDefinition: Definition; effortState: { effort: string } }) => ({
      agentDefinition, sessionEffort: effortState.effort,
      subagentEffort: agentDefinition.effort ?? effortState.effort,
    }),
    ho: async ({ toolUseContext }: { toolUseContext: { resume: unknown } }) => toolUseContext.resume,
    k5t: () => 'high',
    s: {},
    $Q: () => undefined,
    cbe: (definition: Definition) => definition.agentType,
    hss: () => undefined,
    l: () => undefined,
    tn: (model: string) => model,
    f: () => undefined,
    fe: (value: unknown) => value,
    gc: () => false,
    fw: '',
    tWt: { of: () => ({ recordSpawn: () => 'spawned' }) },
    ge: () => false,
    i6: () => true,
    dx: () => undefined,
    rt: () => 'main-agent',
    Dhe: { of: () => ({ closed: new Set<string>() }) },
  }) as Runtime;
  const onProgress = (notice: Notice) => {
    if (notice.type === 'notification') notices.push(notice.notification.text);
  };
  const context = { getAppState: () => ({ effort: 'medium' }), options: {} };
  return { runtime, notices, onProgress, context };
}

const FRESH_LAUNCH_CASES = [
  { requested: 'atlas', resolved: ATLAS_ID, label: 'Atlas', effort: 'xhigh', effective: 'xhigh' },
  { requested: 'sonnet', resolved: 'sonnet', label: 'sonnet', effort: undefined, effective: 'medium' },
  { requested: 'atlas', resolved: ATLAS_ID, label: 'Atlas', effort: 'higher', effective: 'high' },
];

describe('Claude Code 2.1.332 Agent model and effort indicators', () => {
  // Principle: Resistance to refactoring is not negotiable, because a test that fails on every refactor trains the team to ignore failures.
  it.each(FRESH_LAUNCH_CASES)('shows resolved $label and effective $effective effort on fresh launch', async ({
    requested, resolved, label, effort, effective,
  }) => {
    const patch = applyRoutingNoticeTransform(fixture, config);
    const { runtime, notices, onProgress, context } = agentRuntime(patch.content);

    const { row, runner } = await runtime.pn({
      agentInput: { subagent_type: 'reviewer', model: requested, description: 'Review changes', effort },
      toolUseContext: context,
      onProgress,
    });

    const description = 'Review changes · [Model: ' + label + ' · Effort: ' + effective + ']';
    expect({ results: patch.results, row, runnerDescription: runner.description, runnerIdentity: runner.modelFacts.model, notices }).toEqual({
      results: [
        { status: 'OK', name: 'PATCH 10: routing notice' },
        { status: 'OK', name: 'PATCH 10d: agent description indicator' },
      ],
      row: { description, model: resolved },
      runnerDescription: description,
      runnerIdentity: resolved,
      notices: ['Agent reviewer · Model ' + label + ' · Effort ' + effective],
    });
  });
});

describe('Claude Code 2.1.332 resumed Agent indicators', () => {
  // Principle: A test must verify what the code does for its client, never how it does it.
  it('refreshes a saved row with the resumed model and effort without another launch notice', async () => {
    const patch = applyRoutingNoticeTransform(fixture, config);
    const { runtime, notices, onProgress, context } = agentRuntime(patch.content);
    const savedRow = 'Review changes · [Model: Sonnet · Effort: medium]';

    const { row, costControls } = await runtime.Ms({
      agentId: 'saved-agent',
      toolUseContext: {
        ...context,
        resume: {
          admitted: { uiDescription: savedRow },
          requestedModel: 'atlas',
          modelFacts: { model: ATLAS_ID },
          costControls: { subagentEffort: 'xhigh' },
        },
      },
      onProgress,
    });

    expect({ row, effort: costControls?.subagentEffort, notices }).toEqual({
      row: { description: 'Review changes · [Model: Atlas · Effort: xhigh]', model: ATLAS_ID },
      effort: 'xhigh',
      notices: [],
    });
  });

  // Principle: A test must verify what the code does for its client, never how it does it.
  it('shows the resolved model and unspecified effort when resume provides no cost controls', async () => {
    const patch = applyRoutingNoticeTransform(fixture, config);
    const { runtime, notices, onProgress, context } = agentRuntime(patch.content);

    const { row } = await runtime.Ms({
      agentId: 'saved-skill-agent',
      toolUseContext: {
        ...context,
        resume: {
          admitted: { uiDescription: 'Read repository instructions' },
          requestedModel: 'atlas',
          modelFacts: { model: ATLAS_ID },
        },
      },
      onProgress,
    });

    expect({ row, notices }).toEqual({
      row: { description: 'Read repository instructions · [Model: Atlas · Effort: unspecified]', model: ATLAS_ID },
      notices: [],
    });
  });
});

describe('Claude Code 2.1.332 Agent indicators after repatching', () => {
  // Principle: A test must verify what the code does for its client, never how it does it.
  it('sends one notice and shows one annotation after the bundle is patched again', async () => {
    const first = applyRoutingNoticeTransform(fixture, config);
    const repeat = applyRoutingNoticeTransform(first.content, config);
    const { runtime, notices, onProgress, context } = agentRuntime(repeat.content);

    const { row } = await runtime.pn({
      agentInput: { subagent_type: 'reviewer', model: 'atlas', description: 'Review changes' },
      toolUseContext: context,
      onProgress,
    });

    expect({ unchanged: repeat.content === first.content, results: repeat.results, row, notices }).toEqual({
      unchanged: true,
      results: [
        { status: 'SKIP', name: 'PATCH 10: routing notice', extra: 'already integrated' },
        { status: 'SKIP', name: 'PATCH 10d: agent description indicator', extra: 'already integrated' },
      ],
      row: { description: 'Review changes · [Model: Atlas · Effort: medium]', model: ATLAS_ID },
      notices: ['Agent reviewer · Model Atlas · Effort medium'],
    });
  });
});
