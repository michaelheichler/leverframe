import { loadRegistry } from '../registry/io.js';
import { accountModelsCache } from '../registry/account-cache.js';
import { AntigravityError } from './types.js';

export function resolveAntigravityEffortModel(input: {
  accountId: string;
  registryAccountId?: string;
  modelId: string;
  effort?: string;
}): string {
  if (input.effort === undefined) return input.modelId;
  const provider = loadRegistry().providers.find(provider => provider.id === 'antigravity' && provider.enabled);
  const account = input.registryAccountId === undefined ? undefined
    : provider?.accounts?.find(account => account.enabled && account.id === input.registryAccountId);
  const cache = provider && input.registryAccountId !== undefined
    ? account && accountModelsCache(provider, account) : provider?.modelsCache;
  if (!cache || cache.oauthAccountId !== input.accountId) {
    throw new AntigravityError('Antigravity effort catalog does not belong to the selected account. Refresh its models.', 409);
  }
  const source = cache.models.find(model => model.upstreamModelId === input.modelId);
  const targetId = Object.hasOwn(source?.reasoningModelIds ?? {}, input.effort)
    ? source!.reasoningModelIds![input.effort] : undefined;
  const target = cache.models.find(model => model.upstreamModelId === targetId);
  if (!source?.defaultReasoningEffort || !target || target.reasoning === false
    || target.defaultReasoningEffort !== input.effort
    || target.reasoningModelIds?.[source.defaultReasoningEffort] !== source.upstreamModelId) {
    throw new AntigravityError('The selected Antigravity model account does not support the requested effort. Refresh its models.', 400);
  }
  return target.upstreamModelId;
}
