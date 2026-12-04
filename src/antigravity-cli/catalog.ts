import { objectRecord } from '../antigravity/types.js';
import type { CachedModel } from '../registry/types.js';
import { AgyError, type AgyRpc } from './types.js';

interface ConfigOption {
  currentValue?: string;
  values: Array<{ value: string; name: string }>;
}

function configOption(result: unknown, id: string): ConfigOption | undefined {
  const options = objectRecord(result)?.configOptions;
  const option = Array.isArray(options) ? options.map(objectRecord).find(item => item?.id === id) : undefined;
  if (!option || !Array.isArray(option.options)) return undefined;
  const values = option.options.flatMap(item => {
    const entry = objectRecord(item);
    if (typeof entry?.value !== 'string' || !entry.value) return [];
    return [{ value: entry.value, name: typeof entry.name === 'string' && entry.name ? entry.name : entry.value }];
  });
  return { values, ...(typeof option.currentValue === 'string' ? { currentValue: option.currentValue } : {}) };
}

function catalogModel(model: { value: string; name: string }, effort: ConfigOption | undefined): CachedModel {
  return {
    id: model.value, upstreamModelId: model.value, name: model.name,
    modelFormat: 'cloud-code', contextWindowUnconfirmed: true,
    ...(effort?.values.length ? {
      reasoning: true,
      supportedReasoningEfforts: effort.values.map(level => level.value),
      ...(effort.currentValue ? { defaultReasoningEffort: effort.currentValue } : {}),
    } : {}),
  };
}

async function readModels(rpc: AgyRpc, sessionId: string, session: unknown): Promise<CachedModel[]> {
  const models = configOption(session, 'model')?.values ?? [];
  if (!models.length) throw new AgyError('agy returned no available models. Run agy once and sign in.');
  const catalog: CachedModel[] = [];
  for (const model of models) {
    const selected = await rpc.call('session/set_config_option', { sessionId, configId: 'model', value: model.value });
    catalog.push(catalogModel(model, configOption(selected, 'thought_level')));
  }
  return catalog;
}

export async function discoverAgyModels(options: {
  rpc: AgyRpc;
  cwd: string;
  deleteSession: (sessionId: string) => Promise<void>;
}): Promise<CachedModel[]> {
  const { rpc, cwd, deleteSession } = options;
  await rpc.call('initialize', {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: 'leverframe', version: '1' },
  });
  const session = await rpc.call('session/new', { cwd, mcpServers: [] });
  const sessionId = objectRecord(session)?.sessionId;
  if (typeof sessionId !== 'string' || !sessionId) throw new AgyError('agy returned no session.');
  try {
    return await readModels(rpc, sessionId, session);
  } finally {
    await rpc.call('session/close', { sessionId }).catch(() => {});
    await deleteSession(sessionId).catch(() => {});
  }
}
