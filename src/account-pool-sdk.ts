import type { ServerResponse } from 'node:http';
import type { LanguageModel } from 'ai';
import {
  classifyPoolFailure, dispatchWithPool, poolExhaustionMessage, poolExhaustionStatus,
  type PoolAttempt, type PoolBinding, type PoolDispatchResult,
} from './account-pool-dispatch.js';
import { createLanguageModel, isOpenAiOAuth } from './provider-factory.js';
import type { ProviderRuntimeCache } from './provider-runtime-cache.js';
import type { ProxyRoute } from './proxy-request.js';
import type { SdkCallParams } from './sdk-request-translation.js';
import { generateAnthropicResponse, streamAnthropicResponse } from './sdk-adapter.js';
import type { AnthropicUsageTrace } from './sdk-adapter.js';
import { sdkUpstreamErrorDetails } from './upstream-error.js';
import { anthropicError, applyProxyExecutionHeaders } from './proxy-response.js';
import { sendJson } from './http-utils.js';
import type { ExecutionTrackingHandle } from './execution-tracking.js';
import type { RequestExecutionContext } from './request-execution-context.js';
import { createSseHeartbeat } from './sse-heartbeat.js';
import { recordObservation, type CapacityObservation, type PoolKey } from './account-pool.js';
import { AGY_PROVIDER_ID } from './antigravity-cli/types.js';
import { createHash } from 'node:crypto';
import { loadRegistry } from './registry/io.js';
import type { RegistryAccount } from './registry/types.js';
import { routingGuardedFetch } from './routing-before-send.js';
import { routingSdkPoolUnavailable, routingSdkPrecommit, RoutingSdkRejected } from './routing-sdk-outcome.js';
import { resolveTemplateCapabilities } from './provider-template-capabilities.js';

interface RuntimeBinding {
  key: string;
  providerId: string;
  accountId: string;
  generation: string;
}

interface SdkPoolOptions {
  res: ServerResponse;
  route: ProxyRoute;
  params: SdkCallParams | ((account: RegistryAccount) => SdkCallParams);
  cache: ProviderRuntimeCache<LanguageModel>;
  selectorAttemptFetch?: typeof fetch;
  deferRoutingFailure?: boolean;
  sessionId?: string;
  eligibleAccount?: Parameters<typeof dispatchWithPool>[0]['eligibleAccount'];
  accountRejection?: Parameters<typeof dispatchWithPool>[0]['accountRejection'];
  clientModelId: string;
  stream: boolean;
  signal: AbortSignal;
  lifecycle: RequestExecutionContext;
  tracking: ExecutionTrackingHandle;
  contextWindow?: number;
  initialInputTokens?: number;
  onDispatch?: () => void;
  onPart?: (partType: string) => void;
  onUsage?: (usage: AnthropicUsageTrace) => void;
  onOutput?: (chunk: string) => void;
  onComplete?: () => void;
  onExhausted?: () => void;
}

type PoolExhausted = Extract<PoolDispatchResult<unknown>, { kind: 'exhausted' }>;

const runtimeBindings = new WeakMap<ProviderRuntimeCache<LanguageModel>, Map<string, RuntimeBinding>>();

function reconcileBindings(cache: ProviderRuntimeCache<LanguageModel>): void {
  const bindings = runtimeBindings.get(cache);
  if (!bindings) return;
  const active = new Map(loadRegistry().providers.filter(provider => provider.enabled).flatMap(provider =>
    (provider.accounts ?? []).filter(account => account.enabled).map(account => [
      `${provider.id}:${account.id}`, createHash('sha256').update(account.authRef).digest('hex'),
    ])));
  for (const [slot, binding] of bindings) {
    if (active.get(`${binding.providerId}:${binding.accountId}`) === binding.generation) continue;
    cache.forget(binding.key);
    bindings.delete(slot);
  }
}

function bindingKey(cache: ProviderRuntimeCache<LanguageModel>, route: ProxyRoute, binding: PoolBinding): string {
  reconcileBindings(cache);
  const fingerprint = createHash('sha256').update(JSON.stringify([
    binding.generation, binding.apiKey, binding.oauthAccountId, binding.providerData,
  ])).digest('hex');
  const slot = [route.providerId, binding.account.id, route.npm, route.realModelId, route.baseURL ?? ''].join('\x1f');
  const key = `${slot}\x1f${fingerprint}`;
  let bindings = runtimeBindings.get(cache);
  if (!bindings) {
    bindings = new Map();
    runtimeBindings.set(cache, bindings);
  }
  const previous = bindings.get(slot);
  if (previous && previous.key !== key) cache.forget(previous.key);
  bindings.set(slot, { key, providerId: route.providerId!, accountId: binding.account.id, generation: binding.generation });
  return key;
}

export async function getPooledSdkModel(cache: ProviderRuntimeCache<LanguageModel>, route: ProxyRoute, binding: PoolBinding, selectorAttemptFetch?: typeof fetch): Promise<LanguageModel> {
  const key = bindingKey(cache, route, binding);
  const credential = cache.snapshot(key, binding.apiKey);
  const create = (apiKey: string) => createLanguageModel({
    npm: route.npm!, modelId: route.realModelId, apiKey: route.authType === 'none' ? '' : apiKey,
    baseURL: route.baseURL, providerId: route.providerId, templateId: route.templateId, authType: route.authType,
    oauthAccountId: binding.oauthAccountId, providerData: { ...binding.providerData, leverframeAccountId: binding.account.id },
    headers: route.headers,
    useResponsesLite: route.useResponsesLite,
    minimalClientVersion: route.minimalClientVersion,
    fetch: (input, init) => routingGuardedFetch(selectorAttemptFetch ?? fetch)(input, init),
  });
  return selectorAttemptFetch ? create(binding.apiKey) : cache.getHandle(key, credential, snapshot => create(snapshot.credential));
}

function poolKey(route: ProxyRoute): PoolKey {
  return { providerId: route.providerId!, modelId: route.realModelId, billingType: route.authType === 'oauth' ? 'oauth' : 'api' };
}

async function streamPoolResponse(options: SdkPoolOptions, model: LanguageModel, params: SdkCallParams): Promise<void> {
  const { res } = options;
  const startResponse = () => {
    if (res.headersSent) return;
    applyProxyExecutionHeaders(res, options.tracking);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  };
  const heartbeat = createSseHeartbeat(() => {
    startResponse();
    options.lifecycle.markOutputEmitted();
    res.write('event: ping\ndata: {"type":"ping"}\n\n');
  }, () => !res.writableEnded && !res.destroyed);
  try {
    if (!options.deferRoutingFailure) heartbeat.arm();
    await streamAnthropicResponse(model, params, options.clientModelId, chunk => {
      startResponse();
      options.lifecycle.markOutputEmitted();
      options.tracking.observeAnthropicSseText(chunk);
      options.onOutput?.(chunk);
      res.write(chunk);
      heartbeat.reset();
    }, undefined, { abortSignal: options.signal, clientAbortSignal: options.signal, lifecycle: options.lifecycle,
      contextWindow: options.contextWindow, initialInputTokens: options.initialInputTokens,
      onPart: options.onPart, onUsage: options.onUsage });
  } finally {
    heartbeat.clear();
  }
  options.lifecycle.complete();
  res.end();
}

async function sendGeneratedResponse(options: SdkPoolOptions, model: LanguageModel, params: SdkCallParams): Promise<void> {
  const { route, res } = options;
  const response = await generateAnthropicResponse(model, params, options.clientModelId, {
    forceStream: isOpenAiOAuth(route.npm, route.authType, route.providerId), abortSignal: options.signal, lifecycle: options.lifecycle,
    contextWindow: options.contextWindow, onPart: options.onPart, onUsage: options.onUsage,
  });
  options.onOutput?.(JSON.stringify(response));
  options.tracking.observeNonStreamAnthropic(response);
  options.lifecycle.markOutputEmitted();
  options.lifecycle.complete();
  applyProxyExecutionHeaders(res, options.tracking);
  sendJson(res, 200, response);
}

// Because agy retries a 429 itself for about 150 s, and its single account has no failover target.
function agyRetriedRateLimit(route: ProxyRoute, observation: CapacityObservation): boolean {
  return route.providerId === AGY_PROVIDER_ID && observation.status === 'rate_limited' && observation.resetAt === undefined;
}

async function classifyDispatchFailure(options: SdkPoolOptions, binding: PoolBinding, error: unknown): Promise<PoolAttempt<unknown>> {
  const { route, res } = options;
  const details = sdkUpstreamErrorDetails(error);
  const observation = classifyPoolFailure({
    provider: route.providerId!, accountId: binding.account.id, statusCode: details?.statusCode,
    body: details?.data ?? details?.errorContent, headers: details?.responseHeaders, now: Date.now(),
  });
  if (!observation || agyRetriedRateLimit(route, observation)) throw error;
  if (!res.headersSent) return { kind: 'failure', value: error, observation };
  try {
    await recordObservation({ pool: poolKey(route), observation, now: Date.now(), generation: binding.generation });
  } catch {
    console.error('Failed to record account pool observation');
  }
  throw error;
}

async function dispatchPoolAttempt(options: SdkPoolOptions, binding: PoolBinding): Promise<PoolAttempt<unknown>> {
  const prepared = typeof options.params === 'function' ? options.params(binding.account) : options.params;
  const params = { ...prepared, maxRetries: 0 };
  const model = await getPooledSdkModel(options.cache, options.route, binding, options.selectorAttemptFetch);
  try {
    options.onDispatch?.();
    if (options.stream) {
      await streamPoolResponse(options, model, params);
    } else {
      await sendGeneratedResponse(options, model, params);
    }
    options.onComplete?.();
    return { kind: 'success', value: undefined };
  } catch (error) {
    return classifyDispatchFailure(options, binding, error);
  }
}

function rejectDeferredRoutingFailure(options: SdkPoolOptions, result: PoolExhausted, lastClassifiedError: unknown): void {
  if (!options.deferRoutingFailure) return;
  if (lastClassifiedError !== undefined) throw lastClassifiedError;
  const { res, lifecycle } = options;
  if (result.attempted.length === 0 && result.accounts.length === 0
    && result.missingCredentialAccounts?.length && routingSdkPrecommit(res, lifecycle.getSnapshot(), lifecycle.abortSignal)) {
    throw new RoutingSdkRejected({ reason: 'credential_missing', acceptance: 'not_sent', response: 'clear', output: 'none', tool: 'none' });
  }
  if (result.attempted.length === 0 && !result.missingCredentialAccounts?.length) {
    const failure = routingSdkPoolUnavailable(result.accounts, res, lifecycle.getSnapshot(), lifecycle.abortSignal);
    if (failure) throw new RoutingSdkRejected(failure);
  }
}

function sendPoolExhausted(options: SdkPoolOptions, result: PoolExhausted): void {
  options.lifecycle.fail(new Error('Account pool exhausted'));
  options.tracking.fail(undefined);
  options.onExhausted?.();
  applyProxyExecutionHeaders(options.res, options.tracking);
  anthropicError(options.res, poolExhaustionStatus(result), poolExhaustionMessage(result));
}

export async function dispatchSdkPool(options: SdkPoolOptions): Promise<void> {
  const { route } = options;
  let lastClassifiedError: unknown;
  reconcileBindings(options.cache);
  const result = await dispatchWithPool({
    pool: poolKey(route),
    sessionId: options.sessionId,
    accountId: route.accountId,
    eligibleAccount: options.eligibleAccount,
    accountRejection: options.accountRejection,
    maxDispatches: options.selectorAttemptFetch ? 1 : resolveTemplateCapabilities(route)?.maxDispatches,
    skipMissingCredentials: options.deferRoutingFailure === true,
    dispatch: async binding => {
      const attempt = await dispatchPoolAttempt(options, binding);
      if (attempt.kind === 'failure') lastClassifiedError = attempt.value;
      return attempt;
    },
  });
  if (result.kind === 'exhausted') {
    rejectDeferredRoutingFailure(options, result, lastClassifiedError);
    sendPoolExhausted(options, result);
  } else if (result.value !== undefined) {
    throw result.value;
  }
}
