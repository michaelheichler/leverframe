import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discoverAgyModels } from '../src/antigravity-cli/catalog.js';
import { AgyContextSize } from '../src/antigravity-cli/context-size.js';
import { AgyError, type AgyRpc } from '../src/antigravity-cli/types.js';

interface ReportedModel {
  value: string;
  name: string;
  efforts?: { values: string[]; currentValue: string };
}

const neon = { value: 'neon-id', name: 'Gemini 4 Neon', efforts: { values: ['low', 'high'], currentValue: 'high' } };
const carbon = { value: 'carbon-id', name: 'Gemini 4 Carbon', efforts: { values: ['minimal', 'low', 'medium'], currentValue: 'low' } };
const hydrogen = { value: 'hydrogen-id', name: 'Hydrogen' };
const invented = { value: 'zz/quasar:9', name: 'Quasar 9', efforts: { values: ['ludicrous'], currentValue: 'ludicrous' } };
const reportedModels: ReportedModel[] = [neon, carbon, hydrogen, invented];

function selectOption(id: string, currentValue: string, options: Array<{ value: string; name: string }>) {
  return { id, name: id, type: 'select', currentValue, options };
}

function configOptionsFor(selected: ReportedModel, models: ReportedModel[]) {
  const model = selectOption('model', selected.value, models.map(({ value, name }) => ({ value, name })));
  const thoughtLevels = [selected.efforts].filter(efforts => efforts !== undefined)
    .map(({ values, currentValue }) => selectOption('thought_level', currentValue, values.map(value => ({ value, name: value }))));
  return [selectOption('mode', 'default', [{ value: 'default', name: 'Default' }]), model, ...thoughtLevels];
}

function selectReportedModel(params: unknown) {
  const { value } = params as { value: string };
  const selected = reportedModels.find(model => model.value === value);
  if (!selected) throw new Error(`agy does not know the model ${value}`);
  return { configOptions: configOptionsFor(selected, reportedModels) };
}

const reportedSizes: Record<string, number | undefined> = {
  'neon-id': 1_048_576, 'carbon-id': 1_048_576, 'hydrogen-id': undefined, 'zz/quasar:9': 1_000_000,
};

function fakeAgy(overrides: Record<string, () => unknown> = {}, sizes = reportedSizes) {
  const requests: unknown[] = [];
  let selected = neon.value;
  const replies = new Map<string, (params: unknown) => unknown>(Object.entries({
    initialize: () => ({ protocolVersion: 1 }),
    'session/new': () => ({ sessionId: 'session-a', configOptions: configOptionsFor(neon, reportedModels) }),
    'session/set_config_option': (params: unknown) => { selected = (params as { value: string }).value; return selectReportedModel(params); },
    'session/close': () => ({}),
    ...overrides,
  }));
  const rpc: AgyRpc = {
    call: async (method, params) => {
      requests.push({ method, params });
      return replies.get(method)?.(params);
    },
    notify: (method, params) => { requests.push({ method, params }); },
    close: () => {},
  };
  const deleteSession = async (sessionId: string) => { requests.push({ deleted: sessionId }); };
  const settleContextSize = async () => { requests.push({ settled: selected }); return sizes[selected]; };
  return { options: { rpc, cwd: '/work', deleteSession, settleContextSize }, requests };
}

function failWith(message: string) {
  return () => { throw new AgyError(message); };
}

const cleanup = [{ method: 'session/close', params: { sessionId: 'session-a' } }, { deleted: 'session-a' }];

describe('agy model discovery', () => {
  // Principle: Prefer output based tests.
  it('lists every reported model with its own efforts and context window in the order agy reports', async () => {
    const { options } = fakeAgy();

    const models = await discoverAgyModels(options);

    const shared = { modelFormat: 'cloud-code' };
    const thinking = { ...shared, reasoning: true };
    expect(models).toEqual([
      { ...thinking, id: 'neon-id', upstreamModelId: 'neon-id', name: 'Gemini 4 Neon', contextWindow: 1_048_576, supportedReasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high' },
      { ...thinking, id: 'carbon-id', upstreamModelId: 'carbon-id', name: 'Gemini 4 Carbon', contextWindow: 1_048_576, supportedReasoningEfforts: ['minimal', 'low', 'medium'], defaultReasoningEffort: 'low' },
      { ...shared, id: 'hydrogen-id', upstreamModelId: 'hydrogen-id', name: 'Hydrogen', contextWindowUnconfirmed: true },
      { ...thinking, id: 'zz/quasar:9', upstreamModelId: 'zz/quasar:9', name: 'Quasar 9', contextWindow: 1_000_000, supportedReasoningEfforts: ['ludicrous'], defaultReasoningEffort: 'ludicrous' },
    ]);
  });

  // Principle: Mock only at the edge.
  it('asks agy only for model settings, drains the startup window, waits for each window before the next selection, then closes and deletes its session', async () => {
    const { options, requests } = fakeAgy();

    await discoverAgyModels(options);

    const selectModel = (value: string) => ({
      method: 'session/set_config_option', params: { sessionId: 'session-a', configId: 'model', value },
    });
    expect(requests).toEqual([
      { method: 'initialize', params: expect.any(Object) },
      { method: 'session/new', params: { cwd: '/work', mcpServers: [] } },
      { settled: 'neon-id' },
      selectModel('neon-id'), { settled: 'neon-id' }, selectModel('carbon-id'), { settled: 'carbon-id' },
      selectModel('hydrogen-id'), { settled: 'hydrogen-id' }, selectModel('zz/quasar:9'), { settled: 'zz/quasar:9' },
      ...cleanup,
    ]);
  });

  // Principle: Use a parameterized test for several inputs.
  it.each([0, -1, 1.5, 2 ** 53])('keeps a model unconfirmed when its settled window is %s', async size => {
    const { options } = fakeAgy({}, { ...reportedSizes, 'hydrogen-id': size });

    const models = await discoverAgyModels(options);

    expect(models[2]).toEqual({ id: 'hydrogen-id', upstreamModelId: 'hydrogen-id', name: 'Hydrogen', modelFormat: 'cloud-code', contextWindowUnconfirmed: true });
  });
});

describe('failed agy model discovery', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each<{ problem: string; overrides: Record<string, () => unknown> }>([
    { problem: 'a failed model selection', overrides: { 'session/set_config_option': failWith('selection failed') } },
    { problem: 'a missing model option', overrides: { 'session/new': () => ({ sessionId: 'session-a', configOptions: [] }) } },
    { problem: 'an empty model option', overrides: { 'session/new': () => ({ sessionId: 'session-a', configOptions: configOptionsFor(neon, []) }) } },
  ])('rejects with AgyError and removes its session after $problem', async ({ overrides }) => {
    const { options, requests } = fakeAgy(overrides);

    const discovery = discoverAgyModels(options);

    await expect(discovery).rejects.toBeInstanceOf(AgyError);
    expect(requests.slice(-2)).toEqual(cleanup);
  });

  // Principle: Mock only at the edge.
  it('deletes its session when agy fails to close it', async () => {
    const { options, requests } = fakeAgy({ 'session/close': failWith('close failed') });

    await Promise.allSettled([discoverAgyModels(options)]);

    expect(requests.slice(-2)).toEqual(cleanup);
  });
});

describe('agy session that cannot be deleted', () => {
  const deleteSession = async () => { throw new Error('delete failed'); };

  // Principle: Feed input, check the return value.
  it('still returns the discovered models', async () => {
    const { options } = fakeAgy();

    const models = await discoverAgyModels({ ...options, deleteSession });

    expect(models.map(model => model.id)).toEqual(['neon-id', 'carbon-id', 'hydrogen-id', 'zz/quasar:9']);
  });

  // Principle: Feed input, check the return value.
  it('still reports the original discovery error', async () => {
    const selectionError = new AgyError('selection failed');
    const { options } = fakeAgy({ 'session/set_config_option': () => { throw selectionError; } });

    const discovery = discoverAgyModels({ ...options, deleteSession });

    await expect(discovery).rejects.toBe(selectionError);
  });
});

const usageDelayMs = 220;
const sizedModels = [
  { value: 'neon-id', name: 'Gemini 4 Neon', size: 1_048_576 },
  { value: 'opus-id', name: 'Claude Opus', size: 1_000_000 },
  { value: 'carbon-id', name: 'Gemini 4 Carbon', size: 1_048_576 },
  { value: 'sonnet-id', name: 'Claude Sonnet', size: 1_000_000 },
  { value: 'orchestrator-id', name: 'Orchestrator', size: 1_000_000 },
];

function agyReportingSizeChanges(size: AgyContextSize) {
  const models = sizedModels.map(({ value, name }) => ({ value, name }));
  let lastReported: number | undefined;
  const switchTo = (value: string) => {
    const model = sizedModels.find(candidate => candidate.value === value);
    if (!model) throw new Error(`agy does not know the model ${value}`);
    if (model.size !== lastReported) {
      const report = { update: { sessionUpdate: 'usage_update', used: 0, size: model.size } };
      setTimeout(() => size.accept('session/update', report), usageDelayMs);
    }
    lastReported = model.size;
    return { configOptions: [selectOption('model', value, models)] };
  };
  const replies: Record<string, (params: unknown) => unknown> = {
    initialize: () => ({ protocolVersion: 1 }),
    'session/new': () => ({ sessionId: 'session-a', ...switchTo('neon-id') }),
    'session/set_config_option': params => switchTo((params as { value: string }).value),
    'session/close': () => ({}),
  };
  const rpc: AgyRpc = {
    call: async (method, params) => replies[method]?.(params),
    notify: () => {},
    close: () => {},
  };
  return rpc;
}

describe('agy model discovery with the context size agy reports only on change', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Principle: Prefer output based tests.
  it('gives every model its own context window, including models that share the previous size', async () => {
    const size = new AgyContextSize(1000);
    const discovery = discoverAgyModels({
      rpc: agyReportingSizeChanges(size), cwd: '/work', deleteSession: async () => {}, settleContextSize: () => size.settle(),
    });

    await vi.runAllTimersAsync();

    const models = await discovery;
    expect(models.map(({ id, contextWindow }) => ({ id, contextWindow }))).toEqual(
      sizedModels.map(({ value, size: window }) => ({ id: value, contextWindow: window })),
    );
  });
});
