import { fetchAnthropicModels } from './anthropic-models-fetch.js';
import { fetchTemplateModels } from './fetch-template-models.js';
import { loadRegistry, updateRegistry } from './io.js';
import { reconcilePendingCredentialDeletes } from './credential-lifecycle.js';
import { resolveModelSource } from './model-source.js';
import { validateCustomEndpointUrl } from './url-security.js';
import {
  effectiveProviderBaseUrl,
  resolveProviderTemplate,
  syntheticTemplate,
} from './resolve-template.js';
import {
  buildPricingIndex,
  enrichModelsWithPricing,
  enrichPricingAsync,
  loadPricingCache,
  pricingPlatformForProvider,
} from './pricing.js';
import { cachedModelCount, isLikelyPlaceholderKey, resolveRefreshCredential, skipWithCachedModels } from './refresh-credentials.js';
import type { CachedModel, ProviderRegistry, RegistryProvider } from './types.js';
import { buildDynamicOAuthModel, parseOpenAiModelEntries } from './chatgpt-plan-models.js';
import { OPENAI_CHATGPT_PLAN_BASE_URL, OPENAI_CHATGPT_PLAN_PROVIDER_ID } from '../constants.js';
import { loadPreferences } from '../config.js';
import { isFavorite } from '../favorites.js';
import { accountModelId } from '../account-identity.js';
import { isRetiredOpenAiProvider } from './retired-openai.js';
import { extractChatGptAccountId } from '../oauth/chatgpt-codex-login.js';
import { CODEX_CLIENT_VERSION, chatGptPlanUserAgent } from '../openai-chatgpt-plan-client.js';
import { resolveProviderCredential, resolveProviderOAuthAccountId } from '../env.js';
import { classifyFreeStatus, isFreeStatus } from '../free-models.js';
import { redactTraceLine } from '../trace-log.js';
import {
  classifyCopilotModelFailure,
  refreshCopilotModels,
  type CopilotModelFailureKind,
  type CopilotModelSkipDiagnostic,
} from '../copilot/models.js';
import { COPILOT_API_BASE_URL, fetchCopilotModels } from '../copilot/backend.js';
import { refreshAntigravityProviderModels } from '../antigravity/refresh-models.js';
import { refreshAgyProviderModels } from '../antigravity-cli/register.js';
import { AGY_PROVIDER_ID } from '../antigravity-cli/types.js';
import { refreshConfiguredAccounts } from './account-discovery.js';
import { accountModelsCache, primaryRegistryAccountId } from './account-cache.js';

export interface RefreshProviderResult {
  id: string;
  name: string;
  ok: boolean;
  modelSource?: 'live' | 'cache' | 'seed' | 'fallback';
  modelCount?: number;
  previousModelCount?: number;
  skipped?: boolean;
  reason?: string;
  failureKind?: CopilotModelFailureKind;
  failureReason?: string;
  skippedModels?: CopilotModelSkipDiagnostic[];
  accountResults?: Array<{ accountId: string; ok: boolean; reason?: string }>;
}

export interface RefreshModelsResult {
  refreshed: RefreshProviderResult[];
}

interface ScheduledModelRefresh {
  providerIds: ReadonlySet<string>;
  maxAgeMs: number;
}

type OAuthModelRefreshResult = {
  models: CachedModel[];
  baseUrl?: string;
  source: 'live' | 'seed' | 'cache';
  failureReason?: string;
  failureKind?: CopilotModelFailureKind;
  skippedModels?: CopilotModelSkipDiagnostic[];
};

const MAX_DISCOVERY_ERROR_LENGTH = 500;
const CHATGPT_SIGN_IN_REQUIRED = `ChatGPT plan authentication failed. Sign in again with leverframe providers auth ${OPENAI_CHATGPT_PLAN_PROVIDER_ID}.`;

/** Because the saved GitHub login authenticates HTTP. */
async function refreshCopilotOAuthModels(
  provider: RegistryProvider,
  accessToken: string,
): Promise<OAuthModelRefreshResult> {
  return refreshCopilotModels({
    listModels: () => fetchCopilotModels(accessToken),
    cachedModels: provider.modelsCache?.models ?? [],
  });
}

async function refreshOAuthProvider(
  provider: RegistryProvider,
  accessToken: string,
): Promise<OAuthModelRefreshResult> {
  const templateId = provider.templateId ?? provider.id;
  if (templateId === OPENAI_CHATGPT_PLAN_PROVIDER_ID) {
    return refreshChatGptPlanModels(provider, accessToken);
  }
  if (templateId === 'github-copilot') {
    return refreshCopilotOAuthModels(provider, accessToken);
  }
  throw new Error(`refreshOAuthProvider: unsupported template "${templateId}"`);
}

/** Deadline covers bodies because reads can stall. */
async function fetchJsonWithAuth(
  url: string,
  accessToken: string,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<{ body: unknown | null; status?: number; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        ...headers,
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().then(value => redactTraceLine(value, [accessToken]).slice(0, 200)).catch(() => '');
      return { body: null, status: response.status, error: `HTTP ${response.status}${detail ? `: ${detail}` : ''}` };
    }
    return { body: await response.json() };
  } catch (err) {
    return { body: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchChatGptPlanCatalog(authRef: string, accessToken: string) {
  const accountId = extractChatGptAccountId({ access_token: accessToken }) ?? await resolveProviderOAuthAccountId(authRef);
  const url = `${OPENAI_CHATGPT_PLAN_BASE_URL}/models?client_version=${CODEX_CLIENT_VERSION}`;
  return fetchJsonWithAuth(url, accessToken, 10_000, {
    originator: 'leverframe',
    'User-Agent': chatGptPlanUserAgent(CODEX_CLIENT_VERSION),
    ...(accountId ? { 'ChatGPT-Account-Id': accountId } : {}),
  });
}

async function refreshChatGptPlanModels(provider: RegistryProvider, accessToken: string): Promise<OAuthModelRefreshResult> {
  let result = await fetchChatGptPlanCatalog(provider.authRef, accessToken);
  if (result.status === 401) {
    const failure: OAuthModelRefreshResult = {
      models: [], source: 'cache', failureKind: 'authentication', failureReason: CHATGPT_SIGN_IN_REQUIRED,
    };
    let replacement: string | null;
    try {
      replacement = await resolveProviderCredential(
        OPENAI_CHATGPT_PLAN_PROVIDER_ID, provider.authRef, undefined, { rejectedAccessToken: accessToken },
      );
    } catch {
      return failure;
    }
    if (!replacement || replacement === accessToken) return failure;
    result = await fetchChatGptPlanCatalog(provider.authRef, replacement);
    if (result.status === 401) return failure;
  }
  const catalog = result.body as { models?: unknown } | null;
  if (!Array.isArray(catalog?.models) || catalog.models.some((entry: unknown) =>
    entry === null || typeof entry !== 'object' || !('visibility' in entry) || typeof entry.visibility !== 'string'
      || !('slug' in entry) || typeof entry.slug !== 'string' || !entry.slug.trim())) {
    return { models: [], source: 'cache', failureReason: result.error ?? 'Invalid ChatGPT plan model catalog.' };
  }
  const entries = listedOrFavoritePlanModels(provider, catalog.models);
  const models = parseOpenAiModelEntries(entries).map(buildDynamicOAuthModel);
  return { models, source: 'live' };
}

function listedOrFavoritePlanModels(provider: RegistryProvider, entries: Record<string, unknown>[]) {
  const favorites = loadPreferences().favoriteModels ?? [];
  const accountId = primaryRegistryAccountId(provider);
  const saved = (modelId: string) => isFavorite(favorites, { providerId: provider.id, modelId });
  return entries.filter(entry => {
    if (entry.visibility === 'list') return true;
    if (entry.visibility !== 'hide' || entry.supported_in_api !== true || typeof entry.slug !== 'string') return false;
    return saved(entry.slug) || (accountId !== undefined && saved(accountModelId(entry.slug, accountId)));
  });
}

async function refreshApiListProvider(
  provider: RegistryProvider,
  apiKey: string,
): Promise<{ models: CachedModel[]; baseUrl?: string; error?: string; usedStaticFallback?: boolean }> {
  const npm = provider.api.npm ?? '@ai-sdk/openai-compatible';
  const catalogTemplate = resolveProviderTemplate(provider);
  const baseUrl = effectiveProviderBaseUrl(provider, catalogTemplate);

  if (!baseUrl) {
    return { models: [], error: 'Provider has no API base URL configured.' };
  }

  let safeBaseUrl = baseUrl;
  const configuredUrl = provider.api.url?.trim();
  const templateDefault = catalogTemplate?.defaultBaseUrl?.trim();
  if (configuredUrl && configuredUrl !== templateDefault) {
    const urlCheck = await validateCustomEndpointUrl(baseUrl, {
      allowInsecureLocal: catalogTemplate?.apiKeyOptional === true || provider.authType === 'none',
    });
    if (!urlCheck.ok || !urlCheck.normalizedUrl) {
      return { models: [], error: `${urlCheck.error ?? 'Invalid API base URL.'} ${urlCheck.hint ?? ''}`.trim() };
    }
    safeBaseUrl = urlCheck.normalizedUrl;
  }

  const template = catalogTemplate ?? syntheticTemplate(provider, safeBaseUrl);

  if (npm === '@ai-sdk/anthropic') {
    const fetched = await fetchAnthropicModels(safeBaseUrl, apiKey, provider.api.headers);
    if (fetched.error || fetched.models.length === 0) {
      return { models: [], error: fetched.error ?? 'No models returned.', baseUrl: fetched.baseUrl };
    }
    return {
      models: fetched.models.map(m => ({ ...m, apiUrl: fetched.baseUrl })),
      baseUrl: fetched.baseUrl,
    };
  }

  const fetched = await fetchTemplateModels(template, apiKey, safeBaseUrl);
  if (fetched.error || fetched.models.length === 0) {
    return { models: [], error: fetched.error ?? 'No models returned.' };
  }
  const usableModels = !apiKey.trim() && template.anonymousFreeModels
    ? fetched.models.filter(model => isFreeStatus(classifyFreeStatus({
        model,
        providerId: provider.id,
        templateId: provider.templateId,
      })))
    : fetched.models;
  if (usableModels.length === 0) {
    return { models: [], error: 'No free models were returned for anonymous access.' };
  }

  return {
    models: usableModels.map(m => ({
      ...m,
      apiUrl: fetched.baseUrl,
    })),
    baseUrl: fetched.baseUrl,
    usedStaticFallback: fetched.usedStaticFallback,
  };
}

function updateProviderCache(
  registry: ProviderRegistry,
  providerId: string,
  models: CachedModel[],
  baseUrl?: string,
  skippedModels?: CopilotModelSkipDiagnostic[],
): void {
  const idx = registry.providers.findIndex(p => p.id === providerId);
  if (idx < 0) return;
  const now = new Date().toISOString();
  const existing = registry.providers[idx]!;
  const {
    modelDiscoveryError: _previousDiscoveryError,
    modelDiscoveryWarnings: _previousDiscoveryWarnings,
    ...provider
  } = existing;
  registry.providers[idx] = {
    ...provider,
    refreshedAt: now,
    api: (provider.templateId ?? provider.id) === 'github-copilot'
      ? { ...existing.api, npm: '@ai-sdk/openai-compatible', url: COPILOT_API_BASE_URL }
      : baseUrl ? { ...existing.api, url: baseUrl } : existing.api,
    modelsCache: {
      fetchedAt: now,
      models,
    },
    ...(skippedModels?.length ? { modelDiscoveryWarnings: { checkedAt: now, skippedModels } } : {}),
  };
}

function recordCopilotDiscoveryError(
  providerId: string,
  kind: CopilotModelFailureKind,
  reason: string,
  previousRefreshedAt: string | undefined,
): void {
  updateRegistry(registry => {
    const provider = registry.providers.find(entry => entry.id === providerId);
    if (provider?.templateId !== 'github-copilot') return;
    if (provider.refreshedAt !== previousRefreshedAt) return;
    provider.modelDiscoveryError = {
      failedAt: new Date().toISOString(),
      kind,
      reason,
    };
  });
}

function safeCopilotDiscoveryReason(reason: string, accessToken: string | null): string {
  const redacted = redactTraceLine(reason, accessToken === null ? [] : [accessToken]);
  const withoutControlCharacters = Array.from(redacted, character => {
    const code = character.charCodeAt(0);
    return code <= 31 || code >= 127 && code <= 159 ? ' ' : character;
  }).join('');
  const compact = withoutControlCharacters.replace(/\s+/gu, ' ').trim();
  if (compact.length <= MAX_DISCOVERY_ERROR_LENGTH) return compact;
  const marker = ' [truncated]';
  return compact.slice(0, MAX_DISCOVERY_ERROR_LENGTH - marker.length) + marker;
}

function safeCopilotSkippedModels(
  skippedModels: CopilotModelSkipDiagnostic[],
  accessToken: string,
): CopilotModelSkipDiagnostic[] {
  return skippedModels.map(record => ({
    ...record,
    ...(record.modelId === undefined ? {} : { modelId: safeCopilotDiscoveryReason(record.modelId, accessToken) }),
    reason: safeCopilotDiscoveryReason(record.reason, accessToken),
  }));
}

function copilotPartialDiscoveryMessage(skippedModels: CopilotModelSkipDiagnostic[]): string | undefined {
  if (skippedModels.length === 0) return undefined;
  const kinds = ['schema', 'transport-unknown', 'policy', 'non-chat'] as const;
  const counts = kinds.flatMap(kind => {
    const count = skippedModels.filter(record => record.kind === kind).length;
    return count === 0 ? [] : [`${count} ${kind}`];
  });
  return `GitHub Copilot refreshed live models; skipped ${skippedModels.length} records (${counts.join(', ')}).`;
}

function copilotDiscoveryFailureMessage(
  kind: CopilotModelFailureKind,
  reason: string,
  cachedModelCount: number,
): string {
  const detail = reason.length === 0 ? '' : ` (${reason})`;
  const cache = cachedModelCount === 0
    ? ''
    : ` Kept ${cachedModelCount} cached model${cachedModelCount === 1 ? '' : 's'}.`;
  if (kind === 'sdk') {
    return `GitHub Copilot has outdated model metadata${detail}.${cache} Run leverframe providers refresh-models github-copilot.`;
  }
  if (kind === 'authentication') {
    return `GitHub Copilot authentication or subscription validation failed${detail}.${cache} Sign in again with leverframe providers auth github-copilot.`;
  }
  if (kind === 'policy') {
    return `GitHub Copilot exposes no policy-enabled models${detail}.${cache} Check your organization model policy.`;
  }
  if (kind === 'empty') {
    return `GitHub Copilot returned no models${detail}.${cache} Confirm this account has an eligible Copilot subscription.`;
  }
  if (kind === 'schema') {
    return `GitHub Copilot returned unexpected model data${detail}.${cache} Update Leverframe before retrying.`;
  }
  return `GitHub Copilot model discovery failed${detail}.${cache} Try refreshing again later.`;
}

interface DiscoveredProviderModels {
  models: CachedModel[];
  baseUrl?: string;
  modelSource: RefreshProviderResult['modelSource'];
  reason?: string;
  skippedModels?: CopilotModelSkipDiagnostic[];
}

async function discoverOAuthProviderModels(provider: RegistryProvider, apiKey: string | null): Promise<DiscoveredProviderModels | RefreshProviderResult> {
  const identity = { id: provider.id, name: provider.name };
  if (!apiKey) return { ...identity, ok: false, reason: 'OAuth token not available. Sign in again with leverframe providers auth.', failureKind: 'authentication' };
  const result = await refreshOAuthProvider(provider, apiKey);
  if (result.failureKind === 'authentication' && (provider.templateId ?? provider.id) === OPENAI_CHATGPT_PLAN_PROVIDER_ID) {
    return { ...identity, ok: false, modelSource: 'cache', failureKind: result.failureKind,
      reason: CHATGPT_SIGN_IN_REQUIRED, failureReason: result.failureReason };
  }
  const skippedModels = result.skippedModels === undefined ? undefined : safeCopilotSkippedModels(result.skippedModels, apiKey);
  const detail = result.failureReason ? ` (${result.failureReason})` : '';
  if (result.source === 'cache') {
    const reason = result.failureKind === 'schema'
      ? `Copilot returned unexpected model data${detail}. Kept your existing cached model list. Update Leverframe before retrying.`
      : `Live model discovery failed${detail}. Kept your existing cached model list. Try refreshing again later.`;
    return { ...skipWithCachedModels(provider, reason), failureKind: result.failureKind, failureReason: result.failureReason, modelSource: 'cache', skippedModels };
  }
  if (result.source === 'seed' && cachedModelCount(provider) > 0) {
    return skipWithCachedModels(provider, `Live model discovery failed${detail}. Kept your existing cached model list instead of `
      + "overwriting it with leverframe's built-in fallback list. Try refreshing again later.");
  }
  if (!result.models.length && (provider.templateId ?? provider.id) !== OPENAI_CHATGPT_PLAN_PROVIDER_ID) {
    return { ...identity, ok: false, reason: 'No models available for this OAuth provider. Sign in again.' };
  }
  const reason = result.source === 'seed'
    ? `Live model discovery failed${detail}. Showing leverframe's built-in fallback model list, which may not include the newest models yet. Try refreshing again later.`
    : result.source === 'live' && skippedModels ? copilotPartialDiscoveryMessage(skippedModels) : undefined;
  return { models: result.models, modelSource: result.source, reason, skippedModels };
}

async function discoverApiProviderModels(provider: RegistryProvider, apiKey: string | null): Promise<DiscoveredProviderModels | RefreshProviderResult> {
  const identity = { id: provider.id, name: provider.name };
  const keyOptional = provider.authType === 'none' || resolveProviderTemplate(provider)?.apiKeyOptional === true;
  const key = keyOptional && isLikelyPlaceholderKey(apiKey) ? '' : apiKey;
  if (!keyOptional && isLikelyPlaceholderKey(key)) {
    return cachedModelCount(provider) > 0
      ? skipWithCachedModels(provider, 'A placeholder API key is configured. Kept cached model list. Add this provider again via leverframe providers add with a real key to refresh live.')
      : { ...identity, ok: false, reason: 'No usable API key. Add the provider via leverframe providers add with a real key.' };
  }
  if (!keyOptional && !key) return { ...identity, ok: false, reason: 'API key not available. Cannot refresh models.' };
  const fetched = await refreshApiListProvider(provider, key ?? '');
  if (fetched.error) {
    if (/rejected|401|403/.test(fetched.error) && cachedModelCount(provider) > 0) {
      return skipWithCachedModels(provider,
        `${fetched.error} Kept ${cachedModelCount(provider)} cached model${cachedModelCount(provider) === 1 ? '' : 's'} from import. `
        + 'Update your API key via leverframe providers add if you need a live refresh.');
    }
    return { ...identity, ok: false, reason: fetched.error };
  }
  const modelSource = fetched.usedStaticFallback ? 'fallback' : resolveModelSource(provider) === 'static-seed' ? 'seed' : 'live';
  return { models: fetched.models, baseUrl: fetched.baseUrl, modelSource };
}

async function refreshProviderModelsInner(
  providerId: string,
  apiKey: string | null,
  registry: ProviderRegistry,
  scheduled: boolean,
): Promise<RefreshProviderResult> {
  const provider = registry.providers.find(p => p.id === providerId);
  if (!provider) return { id: providerId, name: providerId, ok: false, reason: 'Provider not found.' };
  if (resolveModelSource(provider) === 'manual-only') {
    return { id: provider.id, name: provider.name, ok: true, skipped: true, reason: 'Manual-only provider. The model list is not refreshed automatically.' };
  }
  try {
    const previousModelCount = provider.modelsCache?.models.length ?? 0;
    const oauth = provider.authType === 'oauth'
      && ['github-copilot', OPENAI_CHATGPT_PLAN_PROVIDER_ID].includes(provider.templateId ?? provider.id);
    const result = await (oauth ? discoverOAuthProviderModels(provider, apiKey) : discoverApiProviderModels(provider, apiKey));
    if (!('models' in result)) return result;
    if (scheduled && result.modelSource !== 'live') {
      return { ...skipWithCachedModels(provider, 'Scheduled discovery did not return live models.'), modelSource: 'cache' };
    }
    const platform = pricingPlatformForProvider(provider.templateId, provider.id);
    const models = enrichModelsWithPricing(result.models, buildPricingIndex(loadPricingCache()), platform);
    const published = updateRegistry(current => {
      if (scheduled) {
        const currentProvider = current.providers.find(item => item.id === providerId && item.enabled);
        if (!currentProvider || currentProvider.authRef !== provider.authRef
          || currentProvider.modelsCache?.fetchedAt !== provider.modelsCache?.fetchedAt
          || JSON.stringify(currentProvider.api) !== JSON.stringify(provider.api)) return false;
      }
      updateProviderCache(current, providerId, models, result.baseUrl, result.skippedModels);
      return true;
    });
    if (!published) {
      return { ...skipWithCachedModels(provider, 'The provider changed during scheduled discovery.'), modelSource: 'cache' };
    }
    enrichPricingAsync();
    return {
      id: provider.id, name: provider.name, ok: true, modelSource: result.modelSource, modelCount: models.length,
      previousModelCount: provider.refreshedAt ? previousModelCount : undefined, reason: result.reason, skippedModels: result.skippedModels,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { id: provider.id, name: provider.name, ok: false, reason, failureReason: reason,
      failureKind: (provider.templateId ?? provider.id) === 'github-copilot' ? classifyCopilotModelFailure(error) : undefined };
  }
}

export async function refreshProviderModels(
  providerId: string,
  apiKey: string | null,
  registry = loadRegistry(),
  scheduled = false,
): Promise<RefreshProviderResult> {
  try {
    const configured = registry.providers.find(entry => entry.id === providerId);
    if (configured && isRetiredOpenAiProvider(configured)) {
      return { id: providerId, name: configured.name, ok: false,
        reason: `This OpenAI OAuth entry has retired. Run leverframe providers auth ${OPENAI_CHATGPT_PLAN_PROVIDER_ID}.` };
    }
    if (providerId === AGY_PROVIDER_ID) return await refreshAgyProviderModels(configured, scheduled);
    if (configured && ((configured.accounts?.length ?? 0) > 1 || configured.accounts?.some(account => account.name || account.tag))) {
      return await refreshConfiguredAccounts(configured, (source, key) => source.authType === 'oauth'
        ? discoverOAuthProviderModels(source, key) : discoverApiProviderModels(source, key), scheduled);
    }
    let result = providerId === 'antigravity'
      ? await refreshAntigravityProviderModels(configured, scheduled)
      : await refreshProviderModelsInner(providerId, apiKey, registry, scheduled);
    const provider = registry.providers.find(entry => entry.id === providerId);
    if (
      provider?.templateId === 'github-copilot'
      && (!result.ok || result.skipped)
      && result.reason
    ) {
      const kind = result.failureKind ?? classifyCopilotModelFailure(result.failureReason ?? result.reason);
      const failureReason = safeCopilotDiscoveryReason(result.failureReason ?? result.reason, apiKey);
      result = {
        ...result,
        reason: copilotDiscoveryFailureMessage(kind, failureReason, cachedModelCount(provider)),
        failureKind: kind,
        failureReason,
      };
      if (!scheduled) recordCopilotDiscoveryError(providerId, kind, failureReason, provider.refreshedAt);
    }
    return result;
  } finally {
    if (!scheduled) await reconcilePendingCredentialDeletes();
  }
}

function scheduledProviderDue(provider: RegistryProvider, schedule: ScheduledModelRefresh, now: number): boolean {
  if (!schedule.providerIds.has(provider.id)) return false;
  const accountCaches = (provider.accounts ?? []).filter(account => account.enabled)
    .map(account => accountModelsCache(provider, account));
  const caches = accountCaches.length > 0 ? accountCaches : [provider.modelsCache];
  return caches.some(cache => {
    const fetchedAt = Date.parse(cache?.fetchedAt ?? '');
    return !Number.isFinite(fetchedAt) || fetchedAt > now || now - fetchedAt >= schedule.maxAgeMs;
  });
}

export async function refreshAllProviderModels(
  resolveKey: (provider: RegistryProvider) => Promise<string | null>,
  schedule?: ScheduledModelRefresh,
): Promise<RefreshModelsResult> {
  const registry = loadRegistry();
  const now = Date.now();
  const enabledProviders = registry.providers.filter(provider => provider.enabled && !isRetiredOpenAiProvider(provider)
    && (!schedule || scheduledProviderDue(provider, schedule, now)));
  const refreshed: RefreshProviderResult[] = [];
  const pending = enabledProviders.entries();
  const concurrency = Math.min(3, enabledProviders.length);
  const workers = await Promise.allSettled(Array.from({ length: concurrency }, async () => {
    for (const [index, provider] of pending) {
      const key = await resolveRefreshCredential(provider, resolveKey);
      refreshed[index] = await refreshProviderModels(provider.id, key, registry, schedule !== undefined);
    }
  }));
  const failure = workers.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  return { refreshed };
}
