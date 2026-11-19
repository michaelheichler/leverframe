import { chatGptPlanUserAgent, type ChatGptPlanModelProfile } from './openai-chatgpt-plan-client.js';

const TURN_STATE_HEADER = 'x-codex-turn-state';
const RESPONSES_LITE_HEADER = 'x-openai-internal-codex-responses-lite';
const THREAD_ID_HEADER = 'thread-id';
export const CONVERSATION_KEY = /^relay-(?:session|thread)-[0-9a-f]{32}$/;
const MAX_TRACKED_TURNS = 64;
const TOOL_OUTPUT_TYPES = new Set(['function_call_output', 'custom_tool_call_output']);

export type ChatGptPlanAuth = { accessToken: string; accountId?: string };

export type ChatGptPlanAffinity = { sessionId?: string; threadId?: string; turnState?: string };

export function conversationThreadId(sdkHeaders: HeadersInit | undefined, cacheKey: string | undefined): string | undefined {
  const threadId = new Headers(sdkHeaders).get(THREAD_ID_HEADER);
  return threadId && CONVERSATION_KEY.test(threadId) ? threadId : cacheKey;
}

export function chatGptPlanRequestHeaders(
  sdkHeaders: HeadersInit | undefined,
  auth: ChatGptPlanAuth,
  profile: ChatGptPlanModelProfile,
  affinity: ChatGptPlanAffinity,
): Record<string, string> {
  const headers = new Headers(sdkHeaders);
  for (const name of ['session-id', THREAD_ID_HEADER, 'x-client-request-id', 'chatgpt-account-id', TURN_STATE_HEADER, RESPONSES_LITE_HEADER]) {
    headers.delete(name);
  }
  headers.set('authorization', `Bearer ${auth.accessToken}`);
  headers.set('content-type', 'application/json');
  headers.set('accept', 'text/event-stream');
  headers.set('originator', 'leverframe');
  headers.set('user-agent', chatGptPlanUserAgent(profile.clientVersion));
  headers.set('version', profile.clientVersion);
  if (profile.responsesLite) headers.set(RESPONSES_LITE_HEADER, 'true');
  if (auth.accountId) headers.set('chatgpt-account-id', auth.accountId);
  if (affinity.sessionId) headers.set('session-id', affinity.sessionId);
  if (affinity.threadId) {
    headers.set(THREAD_ID_HEADER, affinity.threadId);
    headers.set('x-client-request-id', affinity.threadId);
  }
  if (affinity.turnState) headers.set(TURN_STATE_HEADER, affinity.turnState);
  return Object.fromEntries(headers);
}

function continuesTurn(input: unknown[]): boolean {
  const last = input.at(-1) as { type?: unknown } | undefined;
  return typeof last?.type === 'string' && TOOL_OUTPUT_TYPES.has(last.type);
}

export function createTurnStateStore() {
  const states = new Map<string, string>();
  return {
    forRequest(threadId: string | undefined, input: unknown[]): string | undefined {
      if (!threadId) return undefined;
      if (continuesTurn(input)) return states.get(threadId);
      states.delete(threadId);
      return undefined;
    },
    capture(threadId: string | undefined, response: Response): void {
      const value = response.headers.get(TURN_STATE_HEADER);
      if (!threadId || !value || !response.ok || states.has(threadId)) return;
      states.set(threadId, value);
      if (states.size > MAX_TRACKED_TURNS) states.delete(states.keys().next().value!);
    },
  };
}
