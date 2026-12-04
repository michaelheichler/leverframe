/** Because Copilot must bypass vendor agent runtimes. */
import type { LanguageModel } from 'ai';
import { createCopilotHttpLanguageModel } from './copilot/provider.js';
import { createAntigravityLanguageModel } from './antigravity/provider.js';
import { createAgyLanguageModel } from './antigravity-cli/provider.js';
import { AGY_PROVIDER_ID } from './antigravity-cli/types.js';
import { createBuiltinAnthropicModel, createBuiltinOpenAiModel } from './language-model-builtins.js';
import { revalidateCustomEndpointUrl } from './registry/url-security.js';
import { neutralClientHeaders } from './neutral-client-request.js';
import { openCodeGoFetch, openCodeGoHeaders } from './opencode-go-headers.js';
import { createCompatibleCacheUsage } from './compatible-cache-usage.js';
import { configureOpenCodeZen } from './opencode-zen-model.js';
import { OPENAI_CHATGPT_PLAN_PROVIDER_ID } from './constants.js';

type SdkProviderFactory = (options: { apiKey: string; baseURL?: string; name?: string; headers?: Record<string, string>; fetch?: typeof fetch }) => {
  (modelId: string): LanguageModel;
  chat: (modelId: string) => LanguageModel;
  responses: (modelId: string) => LanguageModel;
};

const factoryCache = new Map<string, Promise<SdkProviderFactory>>();
export type OpenAiEndpoint = 'responses' | 'chat';

/** Because explicit chat selection must be preserved. */
export function shouldUseOpenAiResponsesEndpoint(_modelId: string, endpoint?: OpenAiEndpoint): boolean {
  return endpoint !== 'chat';
}

export interface VertexProviderConfig {
  project: string;
  location: string;
}

export interface ProviderModelSpec {
  npm: string;
  modelId: string;
  apiKey: string;
  baseURL?: string;
  providerId?: string;
  templateId?: string;
  authType?: 'api' | 'oauth' | 'none';
  oauthAccountId?: string;
  providerData?: Record<string, unknown>;
  vertex?: VertexProviderConfig;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  openAiEndpoint?: OpenAiEndpoint;
  useResponsesLite?: boolean;
  minimalClientVersion?: string;
}

/** Because all Copilot protocols need OAuth isolation. */
export function isSdkMigratedNpm(npm: string | undefined, providerId?: string): boolean {
  return !!npm && (npm !== '@ai-sdk/anthropic' || providerId === 'github-copilot');
}

export function isOpenAiOAuth(npm: string | undefined, authType: string | undefined, providerId?: string): boolean {
  return npm === '@ai-sdk/openai' && authType === 'oauth' && providerId === OPENAI_CHATGPT_PLAN_PROVIDER_ID;
}

/** Because Groq rejects more than 128 tool definitions. */
export function maxToolsForNpm(npm: string | undefined): number | undefined {
  return npm === '@ai-sdk/groq' ? 128 : undefined;
}

/** Because provider factories use different names. */
function findCreateFactory(mod: Record<string, unknown>): SdkProviderFactory {
  for (const value of Object.values(mod)) {
    if (typeof value === 'function' && value.name.startsWith('create')) return value as SdkProviderFactory;
  }
  throw new Error('No create* factory export found in provider package');
}

/** Because optional providers are resolved on demand. */
async function loadSdkProviderFactory(npm: string): Promise<SdkProviderFactory> {
  const cached = factoryCache.get(npm);
  if (cached) return cached;
  const pending = (async () => {
    try {
      const mod = await import(npm);
      return findCreateFactory(mod as Record<string, unknown>);
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? err.code : undefined;
      if (code === 'ERR_MODULE_NOT_FOUND') throw new Error(`SDK provider package not installed: ${npm}. Run: npm install ${npm}`);
      throw err;
    }
  })();
  factoryCache.set(npm, pending);
  pending.catch(() => factoryCache.delete(npm));
  return pending;
}

/** Because endpoint failures need their source identity. */
export class EndpointUrlValidationError extends Error {
  /** Because callers distinguish endpoint rejection. */
  constructor(public readonly url: string, message: string) {
    super(message);
    this.name = 'EndpointUrlValidationError';
  }
}

/** Because Copilot OAuth must not use another backend. */
export async function createLanguageModel(spec: ProviderModelSpec): Promise<LanguageModel> {
  spec = configureOpenCodeZen(spec);
  const { npm, modelId, apiKey, baseURL } = spec;
  if (spec.providerId === AGY_PROVIDER_ID) return createAgyLanguageModel(modelId);
  if (spec.providerId === 'antigravity') {
    if (spec.authType !== 'oauth' || !spec.oauthAccountId) throw new TypeError('Antigravity requires subscription OAuth.');
    return createAntigravityLanguageModel({ modelId, expectedAccountId: spec.oauthAccountId, fetchImpl: spec.fetch,
      registryAccountId: typeof spec.providerData?.leverframeAccountId === 'string' ? spec.providerData.leverframeAccountId : undefined });
  }
  if (baseURL) {
    const isHttp = baseURL.trim().toLowerCase().startsWith('http://');
    const revalidation = await revalidateCustomEndpointUrl(baseURL, { allowInsecureLocal: isHttp });
    if (!revalidation.ok) {
      throw new EndpointUrlValidationError(baseURL,
        `${revalidation.error ?? 'Custom endpoint URL failed security revalidation.'}${revalidation.hint ? ` ${revalidation.hint}` : ''}`);
    }
  }
  spec = { ...spec, fetch: spec.fetch ?? openCodeGoFetch(baseURL), headers: openCodeGoHeaders(baseURL,
    spec.authType === 'oauth' || !spec.headers ? spec.headers : neutralClientHeaders(spec.headers)) };
  if (spec.providerId === 'github-copilot' || npm === '@github/copilot-sdk') {
    return createCopilotHttpLanguageModel({
      npm: npm === '@github/copilot-sdk' ? '@ai-sdk/openai-compatible' : npm,
      modelId, githubToken: apiKey,
    });
  }
  if (npm === '@ai-sdk/openai') return createBuiltinOpenAiModel(spec, shouldUseOpenAiResponsesEndpoint(modelId, spec.openAiEndpoint));
  if (npm === '@ai-sdk/anthropic') return createBuiltinAnthropicModel(spec);
  if (npm === '@ai-sdk/openai-compatible') {
    const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
    const cacheUsage = createCompatibleCacheUsage(baseURL);
    return cacheUsage.wrap(createOpenAICompatible({
      name: spec.providerId ?? 'openai-compatible', baseURL: baseURL ?? '', includeUsage: true,
      metadataExtractor: cacheUsage.metadataExtractor,
      ...(apiKey.trim() ? { apiKey } : {}),
      ...(spec.headers ? { headers: spec.headers } : {}),
      ...(spec.fetch ? { fetch: spec.fetch } : {}),
    })(modelId));
  }
  const create = await loadSdkProviderFactory(npm);
  return create({ apiKey, ...(baseURL ? { baseURL } : {}), ...(spec.headers ? { headers: spec.headers } : {}),
    ...(spec.fetch ? { fetch: spec.fetch } : {}) })(modelId);
}
