import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { compareChatGptPlanPrefixes, fingerprintChatGptPlanPrefix } from './openai-chatgpt-plan-cache-prefix.js';

const SESSION_CACHE_KEY = /^relay-session-[0-9a-f]{32}$/;
const RESPONSE_ID = /^resp_[A-Za-z0-9_-]{1,192}$/;
const MAX_SESSIONS = 64;
const MAX_BASELINE_AGE_MS = 15 * 60 * 1000;

export type ChatGptPlanCompletedResponse = {
  id?: string;
  usage?: {
    input_tokens?: number;
    input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  };
  prompt_cache_diagnostics?: {
    type?: string;
    reason?: string;
    comparison_reusable_tokens?: number;
    cache_missed_tokens?: number;
  };
};

function sessionCacheKey(value: unknown): string | undefined {
  return typeof value === 'string' && SESSION_CACHE_KEY.test(value) ? value : undefined;
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function diagnosticCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z_]{1,48}$/.test(value) ? value : undefined;
}

function reportOpenAiCache(response: ChatGptPlanCompletedResponse): void {
  const details = response.prompt_cache_diagnostics;
  console.error(`[leverframe openai cache] ${JSON.stringify({
    inputTokens: tokenCount(response.usage?.input_tokens),
    cachedTokens: tokenCount(response.usage?.input_tokens_details?.cached_tokens),
    cacheWriteTokens: tokenCount(response.usage?.input_tokens_details?.cache_write_tokens),
    outcome: diagnosticCode(details?.type),
    reason: diagnosticCode(details?.reason),
    reusableTokens: tokenCount(details?.comparison_reusable_tokens),
    missedTokens: tokenCount(details?.cache_missed_tokens),
  })}`);
}

type Fingerprint = ReturnType<typeof fingerprintChatGptPlanPrefix>;

type CacheBaseline = {
  ordinal: number;
  observedAt: number;
  fingerprint: Fingerprint;
  responseId?: string;
};

type CacheRequest = {
  prepared?: { key: string; ordinal: number; fingerprint: Fingerprint; previous?: CacheBaseline };
};

export class ChatGptPlanCacheDiagnostics {
  private readonly baselines = new Map<string, CacheBaseline>();
  private readonly requests = new AsyncLocalStorage<CacheRequest>();
  private readonly digestKey = randomBytes(32);
  private ordinal = 0;

  async withRequest<T>(run: () => PromiseLike<T>): Promise<{ result: T; request: CacheRequest }> {
    const request: CacheRequest = {};
    const result = await this.requests.run(request, async () => run());
    return { result, request };
  }

  prepare(body: Record<string, unknown>): string | undefined {
    const key = sessionCacheKey(body['prompt_cache_key']);
    const request = this.requests.getStore();
    if (!key || !request) return undefined;
    const baseline = this.baselines.get(key);
    const previous = baseline && Date.now() - baseline.observedAt <= MAX_BASELINE_AGE_MS ? baseline : undefined;
    request.prepared = { key, ordinal: ++this.ordinal, fingerprint: fingerprintChatGptPlanPrefix(body, this.digestKey), previous };
    return previous?.responseId;
  }

  record(cacheKey: unknown, response: ChatGptPlanCompletedResponse, request?: CacheRequest): void {
    const key = sessionCacheKey(cacheKey);
    if (!key) return;
    reportOpenAiCache(response);
    const prepared = request?.prepared;
    if (prepared?.key !== key) return;
    if (prepared.previous) {
      const comparison = compareChatGptPlanPrefixes(prepared.previous.fingerprint, prepared.fingerprint);
      console.error(`[leverframe openai prefix] ${JSON.stringify(comparison)}`);
    }
    const baseline = this.baselines.get(key);
    if (baseline && prepared.ordinal <= baseline.ordinal) return;
    const responseId = typeof response.id === 'string' && RESPONSE_ID.test(response.id) ? response.id : undefined;
    this.baselines.delete(key);
    this.baselines.set(key, { ordinal: prepared.ordinal, observedAt: Date.now(), fingerprint: prepared.fingerprint, responseId });
    if (this.baselines.size > MAX_SESSIONS) this.baselines.delete(this.baselines.keys().next().value!);
  }
}

export function createChatGptPlanCacheDiagnostics(): ChatGptPlanCacheDiagnostics {
  return new ChatGptPlanCacheDiagnostics();
}

