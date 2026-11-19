import { streamText } from 'ai';
import { afterEach, expect, it, vi } from 'vitest';
import { createBuiltinOpenAiModel } from '../src/language-model-builtins.js';
import { chatGptPlanClientVersion } from '../src/openai-chatgpt-plan-client.js';
import { createChatGptPlanFetch } from '../src/openai-chatgpt-plan-transport.js';
import { upstreamResponsesStream } from './fixtures/chatgpt-plan-responses.js';

const responsesUrl = 'https://chatgpt.com/backend-api/codex/responses';
const sessionKey = `relay-session-${'a'.repeat(32)}`;
const threadKey = `relay-thread-${'b'.repeat(32)}`;
const otherThreadKey = `relay-thread-${'c'.repeat(32)}`;
const userAgent = /^leverframe\/0\.170\.0 \([^;()]+; [^;()]+\) leverframe\/\d+\.\d+\.\d+/;

afterEach(() => {
  vi.unstubAllEnvs();
});

function token(claims: Record<string, unknown>): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return [part({ alg: 'none' }), part(claims), 'signature'].join('.');
}

function fakeUpstream(turnStates: Array<string | undefined> = [], status = 200) {
  const states = [...turnStates];
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    const state = states.shift();
    const headers = { 'content-type': 'text/event-stream', ...(state ? { 'x-codex-turn-state': state } : {}) };
    return new Response(status === 200 ? 'data: {}\n\n' : '{}', { status, headers });
  });
}

const userMessage = (text: string) => ({ role: 'user', content: [{ type: 'input_text', text }] });
const toolOutput = (callId: string) => ({ type: 'function_call_output', call_id: callId, output: 'done' });

function planRequest(input: object[], options: { thread?: string; sdkHeaders?: Record<string, string>; body?: object } = {}): RequestInit {
  return {
    method: 'POST',
    headers: { ...(options.thread ? { 'thread-id': options.thread } : {}), ...options.sdkHeaders },
    body: JSON.stringify({ model: 'gpt-6.2-sol', stream: true, prompt_cache_key: sessionKey, input, ...options.body }),
  };
}

function sentHeaders(upstream: ReturnType<typeof fakeUpstream>) {
  return upstream.mock.calls.map(([, init]) => Object.fromEntries(new Headers(init?.headers)));
}

function sentBodies(upstream: ReturnType<typeof fakeUpstream>) {
  return upstream.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

it('sends the Codex identity and affinity headers and drops forged ones from the SDK', async () => {
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token', accountId: 'chatgpt-account-1' }, upstream);

  await send(responsesUrl, planRequest([userMessage('Hello')], { thread: threadKey, sdkHeaders: {
    authorization: 'Bearer sdk-key', 'x-extra-sdk': 'kept', 'session-id': 'forged-session',
    'x-codex-turn-state': 'forged-state', 'x-openai-internal-codex-responses-lite': 'true',
    'chatgpt-account-id': 'forged-account', 'x-client-request-id': 'forged-request', version: '0.1.0',
  } }));

  expect(upstream.mock.calls.map(([url, init]) => [url, init?.redirect])).toEqual([[responsesUrl, 'error']]);
  expect(sentHeaders(upstream)).toEqual([{
    authorization: 'Bearer plan-token', 'content-type': 'application/json', accept: 'text/event-stream',
    originator: 'leverframe', 'user-agent': expect.stringMatching(userAgent), version: '0.170.0',
    'chatgpt-account-id': 'chatgpt-account-1', 'session-id': sessionKey,
    'thread-id': threadKey, 'x-client-request-id': threadKey, 'x-extra-sdk': 'kept',
  }]);
});

it.each([
  { label: 'is missing', thread: undefined },
  { label: 'is not a Leverframe conversation key', thread: 'raw-claude-session-id' },
])('uses the session key as the thread when the SDK thread header $label', async ({ thread }) => {
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);

  await send(responsesUrl, planRequest([userMessage('Hello')], { thread }));

  expect(sentHeaders(upstream)[0]).toMatchObject({ 'session-id': sessionKey, 'thread-id': sessionKey, 'x-client-request-id': sessionKey });
  expect(sentHeaders(upstream)[0]).not.toHaveProperty('chatgpt-account-id');
});

it.each([
  { label: 'no include list', include: undefined, expected: ['reasoning.encrypted_content'] },
  { label: 'another include value', include: ['message.output_text.logprobs'], expected: ['message.output_text.logprobs', 'reasoning.encrypted_content'] },
  { label: 'encrypted reasoning already present', include: ['reasoning.encrypted_content'], expected: ['reasoning.encrypted_content'] },
])('always asks for encrypted reasoning when the request has $label', async ({ include, expected }) => {
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);

  await send(responsesUrl, planRequest([userMessage('Hello')], { body: { include, store: true, previous_response_id: 'resp_old' } }));

  expect(sentBodies(upstream)).toEqual([expect.objectContaining({ include: expected, store: false })]);
  expect(sentBodies(upstream)[0]).not.toHaveProperty('previous_response_id');
});

it.each([
  { label: 'no catalog minimum', minimum: undefined, expected: '0.170.0' },
  { label: 'a lower string minimum', minimum: '0.99.0', expected: '0.170.0' },
  { label: 'a higher string minimum', minimum: '0.181.2', expected: '0.181.2' },
  { label: 'a higher patch number compared numerically', minimum: '0.170.10', expected: '0.170.10' },
  { label: 'a higher array minimum', minimum: [0, 175, 0], expected: '0.175.0' },
  { label: 'a malformed minimum', minimum: 'next', expected: '0.170.0' },
])('selects client version $expected for $label', ({ minimum, expected }) => {
  expect(chatGptPlanClientVersion(minimum)).toBe(expected);
});

it('raises the version header and user agent to the catalog minimum of the selected model', async () => {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => upstreamResponsesStream());
  const model = await createBuiltinOpenAiModel({
    npm: '@ai-sdk/openai', modelId: 'gpt-6.2-sol', apiKey: 'plan-token', authType: 'oauth',
    providerId: 'openai-chatgpt-plan', minimalClientVersion: '0.181.2', fetch: upstream,
  }, true);

  await streamText({ model, prompt: 'Hello', maxRetries: 0 }).text;

  const headers = new Headers(upstream.mock.calls[0]![1]!.headers);
  expect([headers.get('version'), headers.get('user-agent')?.split(' ')[0]]).toEqual(['0.181.2', 'leverframe/0.181.2']);
});

it('replaces the SDK authorization and keeps other per-call SDK headers', async () => {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => upstreamResponsesStream());
  const model = await createBuiltinOpenAiModel({
    npm: '@ai-sdk/openai', modelId: 'gpt-6.2-sol', apiKey: 'plan-token', authType: 'oauth',
    providerId: 'openai-chatgpt-plan', fetch: upstream,
  }, true);

  await streamText({
    model, prompt: 'Hello', maxRetries: 0,
    headers: { Authorization: 'Bearer forged', 'x-caller-trace': 'kept', 'thread-id': threadKey },
  }).text;

  const headers = new Headers(upstream.mock.calls[0]![1]!.headers);
  expect([headers.get('authorization'), headers.get('x-caller-trace'), headers.get('thread-id')])
    .toEqual(['Bearer plan-token', 'kept', threadKey]);
});

it('takes the ChatGPT account header from the access token claims before the stored account', async () => {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => upstreamResponsesStream());
  const accessToken = token({ 'https://api.openai.com/auth': { chatgpt_account_id: 'account-from-claims' } });
  const model = await createBuiltinOpenAiModel({
    npm: '@ai-sdk/openai', modelId: 'gpt-6.2-sol', apiKey: accessToken, authType: 'oauth',
    providerId: 'openai-chatgpt-plan', oauthAccountId: 'stored-account', fetch: upstream,
  }, true);

  await streamText({ model, prompt: 'Hello', maxRetries: 0 }).text;

  expect(new Headers(upstream.mock.calls[0]![1]!.headers).get('chatgpt-account-id')).toBe('account-from-claims');
});

it('echoes the first turn state of a turn on each follow-up after a tool result', async () => {
  const upstream = fakeUpstream(['turn-one', 'turn-one-later', undefined]);
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);
  const opening = [userMessage('Run the tests')];

  await send(responsesUrl, planRequest(opening, { thread: threadKey }));
  await send(responsesUrl, planRequest([...opening, toolOutput('call-1')], { thread: threadKey }));
  await send(responsesUrl, planRequest([...opening, toolOutput('call-1'), toolOutput('call-2')], { thread: threadKey }));

  expect(sentHeaders(upstream).map(headers => headers['x-codex-turn-state'])).toEqual([undefined, 'turn-one', 'turn-one']);
});

it('drops the turn state when a user message starts a new turn', async () => {
  const upstream = fakeUpstream(['turn-one', 'turn-two']);
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);
  const history = [userMessage('Run the tests'), toolOutput('call-1')];

  await send(responsesUrl, planRequest([userMessage('Run the tests')], { thread: threadKey }));
  await send(responsesUrl, planRequest([...history, userMessage('Now fix the failure')], { thread: threadKey }));
  await send(responsesUrl, planRequest([...history, userMessage('Now fix the failure'), toolOutput('call-2')], { thread: threadKey }));

  expect(sentHeaders(upstream).map(headers => headers['x-codex-turn-state'])).toEqual([undefined, undefined, 'turn-two']);
});

it('keeps a separate turn state for each conversation thread', async () => {
  const upstream = fakeUpstream(['state-main', 'state-subagent']);
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);

  await send(responsesUrl, planRequest([userMessage('Main task')], { thread: threadKey }));
  await send(responsesUrl, planRequest([userMessage('Subagent task')], { thread: otherThreadKey }));
  await send(responsesUrl, planRequest([userMessage('Main task'), toolOutput('call-main')], { thread: threadKey }));
  await send(responsesUrl, planRequest([userMessage('Subagent task'), toolOutput('call-sub')], { thread: otherThreadKey }));

  expect(sentHeaders(upstream).map(headers => headers['x-codex-turn-state']))
    .toEqual([undefined, undefined, 'state-main', 'state-subagent']);
});

it('does not keep a turn state from a failed response', async () => {
  const upstream = fakeUpstream(['state-from-error'], 400);
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);

  await send(responsesUrl, planRequest([userMessage('Run the tests')], { thread: threadKey }));
  await send(responsesUrl, planRequest([userMessage('Run the tests'), toolOutput('call-1')], { thread: threadKey }));

  expect(sentHeaders(upstream).map(headers => headers['x-codex-turn-state'])).toEqual([undefined, undefined]);
});

it('replays a transient authentication outage with the same bytes and headers', async () => {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => upstream.mock.calls.length === 1
    ? Response.json({ error: { message: 'authentication failed (status=503)', type: 'authentication_error' } }, { status: 401 })
    : new Response('data: {}\n\n', { headers: { 'content-type': 'text/event-stream' } }));
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);

  const response = await send(responsesUrl, planRequest([userMessage('Hello')], { thread: threadKey }));

  expect(response.status).toBe(200);
  expect(upstream).toHaveBeenCalledTimes(2);
  const [first, second] = upstream.mock.calls.map(([url, init]) => [url, init?.body, Object.fromEntries(new Headers(init?.headers))]);
  expect(second).toEqual(first);
});

it('returns a genuine credential rejection without a retry', async () => {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ error: { message: 'invalid token', type: 'authentication_error' } }, { status: 401 }));
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);

  const response = await send(responsesUrl, planRequest([userMessage('Hello')], { thread: threadKey }));

  expect(response.status).toBe(401);
  expect(upstream).toHaveBeenCalledTimes(1);
});
