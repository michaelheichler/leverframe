

import { APICallError, RetryError } from 'ai';
import { AntigravityError } from './antigravity/types.js';
import {
  ProviderTransportError,
  ToolResultImageError,
  type ProviderFailurePhase,
} from './provider-error.js';

interface ApiCallLike {
  message?: string;
  statusCode?: number;
  responseBody?: string;
  data?: { error?: { message?: string; type?: string; code?: string } };
  lastError?: { message?: string; statusCode?: number };
  errors?: Array<{ message?: string; statusCode?: number }>;
}

export interface SdkCompletionDiagnostic {
  finishReason?: string;
  rawFinishReason?: string;
  totalInputTokens?: number;
  uncachedInputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
}

export interface SdkUpstreamErrorDetails {
  statusCode?: number;
  errorContent: string;
  isRetryable: boolean;
  retriesExhausted?: boolean;
  attemptCount: number;
  retryAfterMs?: number;
  providerRequestId?: string;
  failurePhase?: ProviderFailurePhase;
  completion?: SdkCompletionDiagnostic;
  responseHeaders?: Readonly<Record<string, string>>;
  data?: unknown;
}

const COMPLETION_REASON = /^[a-zA-Z0-9_.:/-]{1,128}$/;

function completionDiagnostic(error: ProviderTransportError): SdkCompletionDiagnostic | undefined {
  if (error.phase !== 'completion' || !error.diagnosticDetail) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(error.diagnosticDetail);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  const reason = (value: unknown): string | undefined => (
    typeof value === 'string' && COMPLETION_REASON.test(value) ? value : undefined
  );
  const tokens = (value: unknown): number | undefined => (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
  );
  const diagnostic: SdkCompletionDiagnostic = {
    ...(reason(record.finishReason) ? { finishReason: reason(record.finishReason) } : {}),
    ...(reason(record.rawFinishReason) ? { rawFinishReason: reason(record.rawFinishReason) } : {}),
    ...(tokens(record.totalInputTokens) !== undefined ? { totalInputTokens: tokens(record.totalInputTokens) } : {}),
    ...(tokens(record.uncachedInputTokens) !== undefined ? { uncachedInputTokens: tokens(record.uncachedInputTokens) } : {}),
    ...(tokens(record.cachedInputTokens) !== undefined ? { cachedInputTokens: tokens(record.cachedInputTokens) } : {}),
    ...(tokens(record.outputTokens) !== undefined ? { outputTokens: tokens(record.outputTokens) } : {}),
  };
  return Object.keys(diagnostic).length > 0 ? diagnostic : undefined;
}

function antigravityErrorDetails(error: AntigravityError, attemptCount: number): SdkUpstreamErrorDetails {
  const statusCode = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599
    ? error.statusCode : 502;
  const reason = typeof error.reason === 'string' && /^[A-Z_]{1,64}$/.test(error.reason)
    ? error.reason : undefined;
  const retryAfterMs = error.retryAfterMs !== undefined && Number.isFinite(error.retryAfterMs)
    && error.retryAfterMs >= 0 && error.retryAfterMs <= 604_800_000
    ? error.retryAfterMs : undefined;
  const data = { error: { message: error.publicMessage ?? 'Antigravity request failed.', ...(reason ? { status: reason } : {}) } };
  return {
    statusCode,
    errorContent: JSON.stringify(data),
    isRetryable: statusCode === 429 || statusCode >= 500,
    attemptCount,
    data,
    ...(retryAfterMs === undefined ? {} : {
      retryAfterMs,
      responseHeaders: { 'retry-after': String(retryAfterMs / 1_000) },
    }),
  };
}

export function sdkUpstreamErrorDetails(err: unknown): SdkUpstreamErrorDetails | undefined {
  const retry = RetryError.isInstance(err) ? err : undefined;
  const inner = retry?.lastError ?? err;
  if (inner instanceof AntigravityError) return antigravityErrorDetails(inner, retry?.errors.length ?? 1);
  if (ProviderTransportError.isInstance(inner)) {
    const completion = completionDiagnostic(inner);
    return {
      statusCode: inner.httpStatus,
      errorContent: inner.safeMessage,
      isRetryable: inner.retryable && !inner.retriesExhausted,
      retriesExhausted: inner.retriesExhausted,
      attemptCount: inner.attemptCount,
      retryAfterMs: inner.retryAfterMs,
      providerRequestId: inner.providerRequestId,
      failurePhase: inner.phase,
      ...(inner.responseHeaders ? { responseHeaders: inner.responseHeaders } : {}),
      ...(completion ? { completion } : {}),
    };
  }
  if (ToolResultImageError.isInstance(inner)) {
    return {
      statusCode: 400,
      errorContent: inner.safeMessage,
      isRetryable: false,
      attemptCount: 1,
    };
  }
  if (!APICallError.isInstance(inner)) return undefined;

  let errorContent = inner.responseBody;
  if (!errorContent && inner.data !== undefined) {
    try {
      errorContent = JSON.stringify(inner.data);
    } catch {

    }
  }

  return {
    statusCode: inner.statusCode,
    errorContent: errorContent || inner.message,
    isRetryable: inner.isRetryable,
    attemptCount: retry?.errors.length ?? 1,
    ...(inner.responseHeaders ? { responseHeaders: inner.responseHeaders } : {}),
    ...(inner.data !== undefined ? { data: inner.data } : {}),
  };
}

export function sdkUpstreamResponseHeaders(
  details: SdkUpstreamErrorDetails | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (details?.retryAfterMs !== undefined) {
    headers['Retry-After'] = String(Math.ceil(details.retryAfterMs / 1_000));
  }
  if (details?.providerRequestId) {
    headers['X-Provider-Request-Id'] = details.providerRequestId;
  }
  return headers;
}

export function isContextLengthExceededError(err: unknown, formattedMessage = ''): boolean {
  const details = sdkUpstreamErrorDetails(err);
  const rec = err && typeof err === 'object' ? err as ApiCallLike : undefined;
  const candidates = [
    formattedMessage,
    details?.errorContent,
    rec?.message,
    rec?.responseBody,
    rec?.data?.error?.code,
    rec?.data?.error?.type,
    rec?.data?.error?.message,
    rec?.lastError?.message,
    ...(rec?.errors?.map(error => error.message) ?? []),
  ].filter((value): value is string => typeof value === 'string');

  const hasTokenCount = (value: string) => /\d+\s*tokens?/i.test(value);
  return candidates.some(value => (
    /context_length_exceeded/i.test(value)
    || /maximum context length/i.test(value)
    || (/context window/i.test(value) && hasTokenCount(value))
    || (/prompt is too long/i.test(value) && hasTokenCount(value))
  ));
}

export function messageFromErrorPayload(payload: string | undefined): string | undefined {
  if (!payload?.trim()) return undefined;
  const trimmed = payload.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string };
      message?: string;
    };
    if (typeof parsed.error?.message === 'string' && parsed.error.message.trim()) {
      return parsed.error.message.trim();
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch { /* ignore */ }
  return undefined;
}

export function isTerminalUsageLimitText(...parts: Array<string | undefined>): boolean {
  const text = parts.filter((part): part is string => typeof part === 'string').join('\n');
  if (!text) return false;
  return /GoUsageLimitError|monthly usage limit|weekly limit|out of quota|credit balance is too low|insufficient credits?|usage limit reached|hit your[\s\S]{0,40}limit/i.test(text);
}

export function clientFacingAnthropicStatus(
  upstreamStatus: number,
  message: string,
  errorContent?: string,
): number {
  if (isTerminalUsageLimitText(message, errorContent)) return 400;
  return upstreamStatus;
}

export function formatUpstreamError(err: unknown): string {
  if (!err || typeof err !== 'object') return 'Upstream model request failed.';

  const details = sdkUpstreamErrorDetails(err);
  if (details?.failurePhase) {
    return details.statusCode
      ? `${details.errorContent} (HTTP ${details.statusCode})`
      : details.errorContent;
  }

  const fromDetails = messageFromErrorPayload(details?.errorContent);
  if (fromDetails) {
    const short = sanitizeMessage(fromDetails);
    return details?.statusCode ? `${short} (HTTP ${details.statusCode})` : short;
  }

  const rec = err as ApiCallLike;

  if (rec.data?.error?.message) {
    const short = sanitizeMessage(rec.data.error.message);
    return rec.statusCode ? `${short} (HTTP ${rec.statusCode})` : short;
  }

  if (rec.responseBody) {
    const fromBody = messageFromErrorPayload(rec.responseBody);
    if (fromBody) {
      const short = sanitizeMessage(fromBody);
      return rec.statusCode ? `${short} (HTTP ${rec.statusCode})` : short;
    }
  }

  const last = rec.lastError;
  if (last?.message) {
    const code = last.statusCode;
    const short = sanitizeMessage(last.message);
    return code ? `${short} (HTTP ${code})` : short;
  }

  const fromList = rec.errors?.[rec.errors.length - 1];
  if (fromList?.message) {
    const short = sanitizeMessage(fromList.message);
    return fromList.statusCode ? `${short} (HTTP ${fromList.statusCode})` : short;
  }

  if (rec.message) {
    const short = sanitizeMessage(rec.message);
    if (short && !short.includes('file://') && !short.includes('APICallError') && short.length < 240) {
      return rec.statusCode ? `${short} (HTTP ${rec.statusCode})` : short;
    }
  }

  return 'Upstream model request failed.';
}

export function upstreamHttpStatus(err: unknown, message: string): number {
  const details = sdkUpstreamErrorDetails(err);
  if (details?.statusCode !== undefined) return details.statusCode;
  if (err && typeof err === 'object' && 'statusCode' in err) {
    const code = (err as { statusCode?: number }).statusCode;
    if (typeof code === 'number' && code >= 400 && code <= 599) return code;
  }
  if (message.includes('HTTP 429') || message.includes('429')) return 429;
  if (message.includes('HTTP 400')) return 400;
  return 500;
}

export function anthropicErrorType(status: number): string {
  switch (status) {
    case 400: return 'invalid_request_error';
    case 401: return 'authentication_error';
    case 403: return 'permission_error';
    case 404: return 'not_found_error';
    case 429: return 'rate_limit_error';
    default: return 'api_error';
  }
}

function sanitizeMessage(message: string): string {
  const line = message.split('\n')[0]?.trim() ?? message;
  if (line.startsWith('RetryError') || line.includes('AI_RetryError')) {
    return 'Upstream model request failed after retries.';
  }
  return line;
}
