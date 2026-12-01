import type { CachedModel } from '../registry/types.js';
import { callAntigravityRpc, type DiscoveryOptions } from './discovery.js';
import { ANTIGRAVITY_ORIGIN, AntigravityError, objectRecord, type AntigravityAuthSnapshot } from './types.js';

function positiveLimit(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function catalogModel(id: string, value: unknown): CachedModel | undefined {
  const entry = objectRecord(value);
  if (!entry || !/^gemini-[a-zA-Z0-9_.-]+$/.test(id) || entry.isInternal === true || entry.disabled === true
    || (entry.apiProvider !== undefined && entry.apiProvider !== 'API_PROVIDER_GOOGLE_GEMINI')) return undefined;
  const quota = objectRecord(entry.quotaInfo);
  const fraction = quota?.remainingFraction;
  const contextWindow = positiveLimit(entry.maxTokens);
  return {
    id, upstreamModelId: id,
    name: typeof entry.displayName === 'string' && entry.displayName.trim() ? entry.displayName : id,
    family: 'gemini', brand: 'Google', modelFormat: 'cloud-code', npm: '@ai-sdk/google',
    apiUrl: ANTIGRAVITY_ORIGIN,
    contextWindow, contextWindowUnconfirmed: contextWindow === undefined ? true : undefined,
    outputTokenLimit: positiveLimit(entry.maxOutputTokens),
    ...(Array.isArray(entry.supportedParameters) && entry.supportedParameters.every(value => typeof value === 'string')
      ? { supportedParameters: [...entry.supportedParameters] } : {}),
    ...(typeof entry.supportsThinking === 'boolean' ? { reasoning: entry.supportsThinking } : {}),
    ...(typeof entry.supportsImages === 'boolean' ? { vision: entry.supportsImages } : {}),
    ...(typeof entry.supportsVideo === 'boolean' ? { video: entry.supportsVideo } : {}),
    ...(Number.isSafeInteger(entry.thinkingLevel) && Number(entry.thinkingLevel) >= 0 ? { thinkingLevel: Number(entry.thinkingLevel) } : {}),
    ...(objectRecord(entry.supportedMimeTypes) ? { supportedMimeTypes: Object.entries(objectRecord(entry.supportedMimeTypes)!)
      .filter(([, supported]) => supported === true).map(([mime]) => mime) } : {}),
    subscriptionQuota: {
      remainingFraction: typeof fraction === 'number' && Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 ? fraction : undefined,
      resetTime: typeof quota?.resetTime === 'string' && Number.isFinite(Date.parse(quota.resetTime)) ? quota.resetTime : undefined,
    },
  };
}

function catalogEfforts(value: unknown, models: CachedModel[]): void {
  const available = new Map(models.filter(model => model.reasoning !== false).map(model => [model.id, model]));
  for (const [family, raw] of Object.entries(objectRecord(value) ?? {})) {
    const levels = objectRecord(raw)?.supportedThinkingLevels;
    if (!Array.isArray(levels)) continue;
    const variants: Array<[string, string]> = [];
    for (const level of levels) {
      const suffix = objectRecord(level)?.thinkingSuffix;
      if (typeof suffix !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(suffix)) continue;
      const id = family + '-' + suffix;
      if (available.has(id)) variants.push([suffix, id]);
    }
    const reasoningModelIds = Object.fromEntries(variants);
    for (const [effort, id] of variants) {
      Object.assign(available.get(id)!, { reasoning: true, supportedReasoningEfforts: Object.keys(reasoningModelIds),
        defaultReasoningEffort: effort, reasoningModelIds: { ...reasoningModelIds } });
    }
  }
}

export async function fetchAntigravityModels(auth: AntigravityAuthSnapshot, options: DiscoveryOptions = {}): Promise<CachedModel[]> {
  const response = await callAntigravityRpc(auth.accessToken, 'fetchAvailableModels', { project: auth.projectId }, { ...options, accountId: auth.accountId });
  const entries = objectRecord(response.models);
  if (!entries) throw new AntigravityError('Antigravity returned an invalid model catalog.');
  const models = Object.entries(entries).flatMap(([id, entry]) => {
    const model = catalogModel(id, entry);
    return model ? [model] : [];
  });
  catalogEfforts(response.groupedModels, models);
  if (!models.length) throw new AntigravityError('Antigravity returned no available Gemini models.', 403);
  return models;
}
