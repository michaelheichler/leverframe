import type { LanguageModel } from 'ai';
import { randomUUID } from 'node:crypto';
import { dispatchSdkPool } from './account-pool-sdk.js';
import { ANTIGRAVITY_ORIGIN } from './antigravity/types.js';
import {
  anthropicPromptTooLongMessage,
  estimateAnthropicInputTokens
} from './anthropic-endpoints.js';
import { reportedContextWindow } from './context-window.js';
import { isOpenCodeGoCompatibleEndpoint } from './compatible-cache-usage.js';
import { sendJson } from './http-utils.js';
import { createLanguageModel, effortProviderOptions, isOpenAiOAuth, maxToolsForNpm } from './provider-factory.js';
import {
  revalidateUpstreamUrl, type ProxyRoute
} from './proxy-request.js';
import {
  anthropicError,
  applyProxyExecutionHeaders,
  createTranslationLifecycle
} from './proxy-response.js';
import { isTransientSdkStreamFailure } from './proxy-retry.js';
import { autoReplayMaxRetries } from './request-lifecycle.js';
import {
  anthropicEffortFromRequest,
  claudeAgentTypeHeader,
  extractClaudeSessionId,
  generateAnthropicResponse,
  translateRequest as sdkTranslateRequest,
  sdkTranslationErrorSignature,
  streamAnthropicResponse,
  type AnthropicRequest, type SdkCallParams
} from './sdk-adapter.js';
import { createSseHeartbeat, DELAY_FIRST_HEARTBEAT } from './sse-heartbeat.js';
import { supportsSelectorSdkTransport } from './routing-selector-attempt.js';
import { routingSdkFailure, routingSdkPrecommit, RoutingSdkRejected } from './routing-sdk-outcome.js';
import {
  writeInferenceResponseErrorLog,
  writeInferenceResponseLifecycleLog,
} from './trace-log.js';
import {
  anthropicErrorType,
  clientFacingAnthropicStatus,
  formatUpstreamError,
  isContextLengthExceededError,
  isTerminalUsageLimitText,
  sdkUpstreamErrorDetails,
  sdkUpstreamResponseHeaders,
  upstreamHttpStatus,
} from './upstream-error.js';


import type { ProxyMessageContext } from './proxy-message-context.js';
import { loadRegistry } from './registry/io.js';
import { accountModelsCache } from './registry/account-cache.js';
import { normalizeGoogleModelId } from './registry/google-model-id.js';
import type { CachedModel, RegistryAccount, RegistryProvider } from './registry/types.js';
import { routingSdkUsage } from './routing-inference-log.js';
import type { AnthropicUsageTrace } from './sdk-adapter.js';

function upstreamUsageLogPath(state: ProxyMessageContext): string | undefined {
  const { route, context } = state;
  const go = route.npm === '@ai-sdk/openai-compatible' && route.authType !== 'oauth' && route.authType !== 'none'
    && isOpenCodeGoCompatibleEndpoint(route.baseURL);
  const antigravity = route.providerId === 'antigravity' && route.npm === '@ai-sdk/google' && route.authType === 'oauth'
    && route.baseURL?.replace(/\/$/, '') === ANTIGRAVITY_ORIGIN;
  return go || antigravity ? context.inferenceLogPath : undefined;
}

function proxySdkUsageObserver(state: ProxyMessageContext): ((usage: AnthropicUsageTrace) => void) | undefined {
  const logPath = upstreamUsageLogPath(state);
  if (!logPath && !state.routingUsage && !state.selectorUsage) return undefined;
  return usage => {
    const measured = routingSdkUsage(usage);
    if (logPath) writeInferenceResponseLifecycleLog(logPath, {
      ...measured,
      event: 'upstream_usage',
      requestId: state.relayRequestId ?? state.trackedRequestId,
      modelId: usage.model,
      provider: state.providerId,
      route: 'translated',
      totalInputTokens: usage.totalInputTokens,
      openCodeGoAllowanceUsd: usage.openCodeGoAllowanceUsd,
    });
    state.routingUsage?.(measured);
    state.selectorUsage?.(measured);
  };
}

type ProxyTranslationLifecycle=ReturnType<typeof createTranslationLifecycle>;

export async function handleProxySdk(state: ProxyMessageContext): Promise<void> {
  const { res, route, providerId, relayRequestId, clientModelId, context }=state;
  const { inferenceLogPath }=context;
  if(route.baseURL&&!await revalidateUpstreamUrl(route.baseURL)) {
    anthropicError(res, 400, 'Custom endpoint URL failed security revalidation.');
    return;
  }
  const openAiOAuth=isOpenAiOAuth(route.npm, route.authType, providerId);
  const translationLifecycle=createTranslationLifecycle(
    inferenceLogPath, relayRequestId, clientModelId,
    route.providerId??route.aliasId.split(':')[1]??'unknown',
  );
  try {
    const prepared=prepareProxySdk(state, openAiOAuth);
    await executeProxySdk(state, prepared, openAiOAuth, translationLifecycle);
  } catch(err) {
    if (err instanceof UnsupportedProxyEffort && !res.headersSent) {
      state.requestExecution.fail(err);
      state.tracking.fail(undefined);
      translationLifecycle?.fail(err.name);
      applyProxyExecutionHeaders(res, state.tracking);
      anthropicError(res, 400, err.message);
      return;
    }
    if (state.routingAttempt && err instanceof RoutingSdkRejected
      && routingSdkPrecommit(state.res, state.requestExecution.getSnapshot(), state.requestExecution.abortSignal)) throw err;
    const failure = state.routingAttempt && routingSdkFailure(err, state.res, state.requestExecution.getSnapshot(),
      state.requestExecution.abortSignal, state.providerId);
    if (failure) throw new RoutingSdkRejected(failure);
    respondProxySdkFailure(state, translationLifecycle, err);
  }
}

class UnsupportedProxyEffort extends Error {
  constructor() {
    super('The selected model account does not support the requested effort.');
    this.name = 'UnsupportedProxyEffort';
  }
}

function cachedModelServesRoute(model: CachedModel, realModelId: string, providerNpm?: string): boolean {
  const npm = model.npm ?? providerNpm;
  return [model.id, model.upstreamModelId].some(id => normalizeGoogleModelId(id, npm).id === realModelId);
}

function currentAccountEffort(route: ProxyRoute, account?: RegistryAccount, provider?: RegistryProvider): ProxyRoute {
  if (!route.providerId) return route;
  provider ??= loadRegistry().providers.find(candidate => candidate.id === route.providerId && candidate.enabled);
  if (!provider) return route;
  account ??= provider.accounts?.find(candidate => candidate.enabled
    && (route.accountId ? candidate.id === route.accountId : candidate.authRef === provider.authRef));
  const cache = account ? accountModelsCache(provider, account) : provider.modelsCache;
  if (!cache) return route;
  const model = cache.models.find(candidate => cachedModelServesRoute(candidate, route.realModelId, provider.api.npm));
  return { ...route,
    reasoning: model?.reasoning,
    supportedReasoningEfforts: model?.supportedReasoningEfforts,
    defaultReasoningEffort: model?.defaultReasoningEffort,
    supportsReasoningToggle: model?.supportsReasoningToggle,
    supportedParameters: model?.supportedParameters,
  };
}

function proxyReasoningMetadata(route: ProxyRoute) {
  return {
    providerId: route.providerId,
    templateId: route.templateId,
    apiBaseUrl: route.baseURL,
    supportedParameters: route.supportedParameters,
    reasoning: route.reasoning,
    supportsTemperature: route.supportsTemperature,
    supportedReasoningEfforts: route.supportedReasoningEfforts,
    defaultReasoningEffort: route.defaultReasoningEffort,
    supportsReasoningSummaries: route.supportsReasoningSummaries,
    supportsReasoningSummaryParameter: route.supportsReasoningSummaryParameter,
    supportsParallelToolCalls: route.supportsParallelToolCalls,
    supportsReasoningToggle: route.supportsReasoningToggle,
    supportsPromptCacheBreakpoints: route.supportsPromptCacheBreakpoints,
    interleavedReasoningField: route.interleavedReasoningField,
    upstreamModelId: route.realModelId,
  };
}

function effortRejection(route: ProxyRoute, effort: string | undefined, metadata = proxyReasoningMetadata(route)) {
  return effort && !effortProviderOptions(route.npm!, effort, route.realModelId, metadata)
    ? new UnsupportedProxyEffort() : undefined;
}

function prepareProxySdk(state: ProxyMessageContext, openAiOAuth: boolean) {
  const { req, route, anthropicBody, clientModelId } = state;
  const claudeSessionIdHeader = Array.isArray(req.headers['x-claude-code-session-id'])
    ? req.headers['x-claude-code-session-id'][0] : req.headers['x-claude-code-session-id'];
  const claudeSessionId = extractClaudeSessionId(anthropicBody, claudeSessionIdHeader);
  const sdkRequestBody: AnthropicRequest = { ...anthropicBody, model: clientModelId, messages: anthropicBody.messages ?? [] };
  let requiredEffort = anthropicEffortFromRequest(sdkRequestBody);
  let firstParams: SdkCallParams | undefined;
  return {
    claudeSessionId,
    accountRejection: (account: RegistryAccount, provider: RegistryProvider) => requiredEffort
      ? effortRejection(currentAccountEffort(route, account, provider), requiredEffort) : undefined,
    params: (account?: RegistryAccount) => {
      if (firstParams) return firstParams;
      const accountRoute = currentAccountEffort(route, account);
      firstParams = translateProxySdk(state, sdkRequestBody, openAiOAuth, claudeSessionId, accountRoute);
      const defaultEffort = accountRoute.defaultReasoningEffort;
      if (!requiredEffort && !state.routingBound && defaultEffort && !effortRejection(accountRoute, defaultEffort)) {
        requiredEffort = defaultEffort;
      }
      return firstParams;
    },
  };
}

function translateProxySdk(state: ProxyMessageContext, sdkRequestBody: AnthropicRequest, openAiOAuth: boolean,
  claudeSessionId: string | undefined, route: ProxyRoute): SdkCallParams {
  const { req, anthropicBody, clientWantsStream, context: { plog } } = state;
  const reasoningMetadata = proxyReasoningMetadata(route);
  const rejection = effortRejection(route, anthropicEffortFromRequest(sdkRequestBody), reasoningMetadata);
  if (rejection) throw rejection;
  const params=sdkTranslateRequest(sdkRequestBody, route.npm!, {
    defaultEffort: state.routingBound ? undefined : route.defaultReasoningEffort,
    openAiOAuth,
    claudeSessionId,
    claudeAgentType: claudeAgentTypeHeader(req.headers['x-claude-code-agent-type']),
    maxTools: maxToolsForNpm(route.npm),
    reasoningMetadata,
  });
  if (state.selectorAttemptFetch || state.routingAttempt) params.maxRetries = 0;
  plog(() =>
    `sdk: npm=${route.npm} model=${route.realModelId}, stream=${clientWantsStream}, `+
    `tools=${anthropicBody.tools?.length??0}, msgs=${params.messages.length}`,
  );
  return params;
}

type PreparedProxySdk=ReturnType<typeof prepareProxySdk>;

async function executeProxySdk(state: ProxyMessageContext, prepared: PreparedProxySdk, openAiOAuth: boolean, translationLifecycle: ProxyTranslationLifecycle): Promise<void> {
  const { res, route, anthropicBody, clientModelId, clientWantsStream, clientAbort, requestExecution,
    tracking, providerId, credentialRouteKey, credential, pooledSdk, context }=state;
  const { providerRuntimeCache }=context;
  const { claudeSessionId }=prepared;
  if (state.selectorAttemptFetch && !supportsSelectorSdkTransport(route.npm, providerId)) {
    throw new Error('Selector transport cannot enforce its attempt limit.');
  }
  if(pooledSdk) {
    await dispatchSdkPool({
      res, route, params: prepared.params, cache: providerRuntimeCache, sessionId: claudeSessionId,
      selectorAttemptFetch: state.selectorAttemptFetch,
      deferRoutingFailure: state.routingAttempt,
      eligibleAccount: state.eligibleAccount,
      accountRejection: prepared.accountRejection,
      clientModelId, stream: clientWantsStream, signal: clientAbort.signal, lifecycle: requestExecution, tracking,
      contextWindow: reportedContextWindow(route.contextWindow, route.contextWindowUnconfirmed),
      initialInputTokens: estimateAnthropicInputTokens(anthropicBody),
      onDispatch: () => translationLifecycle?.dispatched(), onPart: part => translationLifecycle?.onPart(part),
      onOutput: chunk => translationLifecycle?.onOutput(chunk), onComplete: () => translationLifecycle?.complete(),
      onExhausted: () => translationLifecycle?.fail('PoolExhausted'),
      onUsage: proxySdkUsageObserver(state),
    });
    return;
  }
  const params = prepared.params();
  const createModel = (handleCredential: NonNullable<typeof credential>) => createLanguageModel({
      npm: route.npm!,
      modelId: route.realModelId,
      apiKey: handleCredential.credential,
      baseURL: route.baseURL,
      providerId: providerId==='github-copilot'? providerId:route.providerId??route.aliasId, templateId: route.templateId,
      authType: route.authType,
      oauthAccountId: route.oauthAccountId,
      useResponsesLite: route.useResponsesLite,
      minimalClientVersion: route.minimalClientVersion,
      providerData: route.providerData,
      headers: route.headers,
      ...(state.selectorAttemptFetch ? { fetch: state.selectorAttemptFetch } : {}),
    });
  const model=state.selectorAttemptFetch ? await createModel(credential!)
    : await providerRuntimeCache.getHandle(credentialRouteKey, credential!, createModel);
  translationLifecycle?.dispatched();
  if(clientWantsStream) {
    await streamProxySdk(state, params, model, translationLifecycle);
  } else {
    await generateProxySdk(state, params, model, openAiOAuth, translationLifecycle);
  }
}

async function streamProxySdk(state: ProxyMessageContext, params: SdkCallParams, model: LanguageModel, translationLifecycle: ProxyTranslationLifecycle): Promise<void> {
  const { res, clientAbort, requestExecution, tracking }=state;
  const writeStreamChunk=(chunk: string) => {
    requestExecution.markOutputEmitted();
    translationLifecycle?.onOutput(chunk);
    tracking.observeAnthropicSseText(chunk);
    if(!res.headersSent) {
      applyProxyExecutionHeaders(res, tracking);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
    }
    res.write(chunk);
    heartbeat.reset();
  };
  const heartbeat=createSseHeartbeat(() => {
    if(!res.headersSent) {
      applyProxyExecutionHeaders(res, tracking);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
    }
    res.write('event: ping\ndata: {"type":"ping"}\n\n');
  }, () => !res.writableEnded&&!res.destroyed, DELAY_FIRST_HEARTBEAT);
  const clearHeartbeat=() => heartbeat.clear();
  clientAbort.signal.addEventListener('abort', clearHeartbeat, { once: true });
  if (!state.routingAttempt) heartbeat.arm();
  try {
    await streamProxySdkWithReplay(state, params, model, translationLifecycle, writeStreamChunk);
    translationLifecycle?.complete();
    requestExecution.markStreamActivity();
    requestExecution.complete();
    if(!res.headersSent) writeStreamChunk('');
    res.end();
  } finally {
    heartbeat.clear();
    clientAbort.signal.removeEventListener('abort', clearHeartbeat);
  }
}

async function streamProxySdkWithReplay(state: ProxyMessageContext, params: SdkCallParams, model: LanguageModel, translationLifecycle: ProxyTranslationLifecycle, writeStreamChunk: (chunk: string) => void): Promise<void> {
  const { route, anthropicBody, clientModelId, clientAbort, requestExecution, tracking, context }=state;
  const { plog }=context;
  const maxRetries=state.selectorAttemptFetch || state.routingAttempt ? 0 : autoReplayMaxRetries();
  let retryCount=0;
  while(true) {
    try {
      await streamAnthropicResponse(
        model,
        params,
        clientModelId,
        writeStreamChunk,
        plog,
        {
          onPart: partType => translationLifecycle?.onPart(partType),
          contextWindow: reportedContextWindow(route.contextWindow, route.contextWindowUnconfirmed),
          initialInputTokens: estimateAnthropicInputTokens(anthropicBody),
          abortSignal: clientAbort.signal,
          clientAbortSignal: clientAbort.signal,
          lifecycle: requestExecution,
          onUsage: proxySdkUsageObserver(state),
        },
      );
      break;
    } catch(error) {
      if(retryCount>=maxRetries
        ||!requestExecution.canReplay()
        ||!isTransientSdkStreamFailure(error)) {
        throw error;
      }
      retryCount+=1;
      const reason=sdkTranslationErrorSignature(error);
      requestExecution.recordRetryAttempt({ attempt: retryCount, reason });
      tracking.recordRetryAttempt();
      plog(() => `sdk auto-replay: retry=${retryCount}/${maxRetries} reason=${reason}`);
    }
  }
}

async function generateProxySdk(state: ProxyMessageContext, params: SdkCallParams, model: LanguageModel, openAiOAuth: boolean, translationLifecycle: ProxyTranslationLifecycle): Promise<void> {
  const { res, route, clientModelId, clientAbort, requestExecution, tracking, context }=state;
  const { plog }=context;

  const anthropicResponse=await generateAnthropicResponse(model, params, clientModelId, {
    forceStream: openAiOAuth,
    contextWindow: reportedContextWindow(route.contextWindow, route.contextWindowUnconfirmed),
    abortSignal: clientAbort.signal,
    onPart: partType => translationLifecycle?.onPart(partType),
    lifecycle: requestExecution,
    log: plog,
    onUsage: proxySdkUsageObserver(state),
  });
  translationLifecycle?.onOutput(JSON.stringify(anthropicResponse));
  translationLifecycle?.complete();
  requestExecution.markStreamActivity();
  requestExecution.markOutputEmitted();
  requestExecution.complete();
  tracking.observeNonStreamAnthropic(anthropicResponse);
  applyProxyExecutionHeaders(res, tracking);
  sendJson(res, 200, anthropicResponse);
}

function respondProxySdkFailure(state: ProxyMessageContext, translationLifecycle: ProxyTranslationLifecycle, err: unknown): void {
  const { res, route, anthropicBody, clientModelId, relayRequestId, clientAbort, requestExecution, tracking, context }=state;
  const { plog, inferenceLogPath }=context;
  if(clientAbort.signal.aborted) {
    translationLifecycle?.cancel();
    return;
  }
  requestExecution.fail(err);
  tracking.fail(undefined);
  const sdkErrorSignature=sdkTranslationErrorSignature(err);
  translationLifecycle?.fail(
    err instanceof Error? err.name:'UpstreamError',
    sdkErrorSignature,
  );
  const message=formatUpstreamError(err);
  const details=sdkUpstreamErrorDetails(err);
  const upstreamStatus=details?.statusCode??upstreamHttpStatus(err, message);
  const clientStatus=clientFacingAnthropicStatus(
    upstreamStatus,
    message,
    details?.errorContent,
  );
  const terminalUsageLimit=clientStatus!==upstreamStatus
    &&isTerminalUsageLimitText(message, details?.errorContent);
  const contextLengthExceeded=upstreamStatus===400
    &&isContextLengthExceededError(err, message);
  const reportedWindow=reportedContextWindow(route.contextWindow, route.contextWindowUnconfirmed);
  const clientMessage=contextLengthExceeded&&reportedWindow!==undefined
    ? anthropicPromptTooLongMessage(
      anthropicBody,
      reportedWindow,
    )
    :message;
  plog(() => `sdk error: ${message}${details?.errorContent? ` - body: ${details.errorContent}`:''}`);
  if(inferenceLogPath&&upstreamStatus>=400) {
    writeInferenceResponseErrorLog(inferenceLogPath, {
      ...(relayRequestId? { requestId: relayRequestId }:{}),
      modelId: clientModelId,
      provider: route.providerId??route.aliasId.split(':')[1]??'unknown',
      route: 'translated',
      statusCode: upstreamStatus,
      errorContent: details?.errorContent??message,
      isRetryable: terminalUsageLimit? false:details?.isRetryable,
      attemptCount: details?.attemptCount,
      retryAfterMs: details?.retryAfterMs,
      completion: details?.completion,
    });
  }
  if(!res.headersSent) {
    if(!terminalUsageLimit) {
      for(const [name, value] of Object.entries(sdkUpstreamResponseHeaders(details))) {
        res.setHeader(name, value);
      }
    }
    anthropicError(
      res,
      clientStatus===500? 502:clientStatus,
      clientMessage,
      contextLengthExceeded? (relayRequestId??randomUUID()):undefined,
    );
  } else {
    const errorType=anthropicErrorType(clientStatus);
    res.write(`event: error\ndata: ${JSON.stringify({
      type: 'error',
      error: {
        type: errorType,
        message: clientMessage,
        status_code: clientStatus,
        ...(!terminalUsageLimit&&details?.retryAfterMs!==undefined
          ? { retry_after: Math.ceil(details.retryAfterMs/1_000) }
          :{}),
      },
      ...(contextLengthExceeded? { request_id: relayRequestId??randomUUID() }:{}),
    })}\n\n`);
    res.end();
  }
}
