import { describe, expect, it } from 'vitest';
import { discoverAgyModels } from '../src/antigravity-cli/catalog.js';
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

function fakeAgy(overrides: Record<string, () => unknown> = {}) {
  const requests: unknown[] = [];
  const replies = new Map<string, (params: unknown) => unknown>(Object.entries({
    initialize: () => ({ protocolVersion: 1 }),
    'session/new': () => ({ sessionId: 'session-a', configOptions: configOptionsFor(neon, reportedModels) }),
    'session/set_config_option': selectReportedModel,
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
  return { options: { rpc, cwd: '/work', deleteSession }, requests };
}

function failWith(message: string) {
  return () => { throw new AgyError(message); };
}

const cleanup = [{ method: 'session/close', params: { sessionId: 'session-a' } }, { deleted: 'session-a' }];

describe('agy model discovery', () => {
  // Principle: Prefer output based tests.
  it('lists every reported model with its own efforts in the order agy reports', async () => {
    const { options } = fakeAgy();

    const models = await discoverAgyModels(options);

    const shared = { modelFormat: 'cloud-code', contextWindowUnconfirmed: true };
    const thinking = { ...shared, reasoning: true };
    expect(models).toEqual([
      { ...thinking, id: 'neon-id', upstreamModelId: 'neon-id', name: 'Gemini 4 Neon', supportedReasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high' },
      { ...thinking, id: 'carbon-id', upstreamModelId: 'carbon-id', name: 'Gemini 4 Carbon', supportedReasoningEfforts: ['minimal', 'low', 'medium'], defaultReasoningEffort: 'low' },
      { ...shared, id: 'hydrogen-id', upstreamModelId: 'hydrogen-id', name: 'Hydrogen' },
      { ...thinking, id: 'zz/quasar:9', upstreamModelId: 'zz/quasar:9', name: 'Quasar 9', supportedReasoningEfforts: ['ludicrous'], defaultReasoningEffort: 'ludicrous' },
    ]);
  });

  // Principle: Mock only at the edge.
  it('asks agy only for model settings, then closes and deletes its session', async () => {
    const { options, requests } = fakeAgy();

    await discoverAgyModels(options);

    const selectModel = (value: string) => ({
      method: 'session/set_config_option', params: { sessionId: 'session-a', configId: 'model', value },
    });
    expect(requests).toEqual([
      { method: 'initialize', params: expect.any(Object) },
      { method: 'session/new', params: { cwd: '/work', mcpServers: [] } },
      selectModel('neon-id'), selectModel('carbon-id'), selectModel('hydrogen-id'), selectModel('zz/quasar:9'),
      ...cleanup,
    ]);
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
