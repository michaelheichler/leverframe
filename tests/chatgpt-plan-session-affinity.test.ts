import { expect, it } from 'vitest';
import { claudeSessionPromptCacheKey, translateRequest } from '../src/sdk-adapter.js';

const mainSession = '33333333-3333-4333-8333-333333333333';
const writeTool = { name: 'Write', description: 'Write source files.', input_schema: { type: 'object' }, defer_loading: true };
const searchTool = { name: 'ToolSearch', description: 'Find deferred tools.', input_schema: { type: 'object' } };

const readTool = { name: 'Read', description: 'Read source files.', input_schema: { type: 'object' } };

function request(sessionId?: string) {
  return {
    model: 'gpt-5.6-sol', system: 'You are a coding assistant.',
    messages: [{ role: 'user' as const, content: 'Inspect the request path.' }], tools: [readTool],
    ...(sessionId ? { metadata: { user_id: JSON.stringify({ session_id: sessionId }) } } : {}),
  };
}

function oauthParams(body: Parameters<typeof translateRequest>[0], claudeSessionId?: string) {
  return translateRequest(body, '@ai-sdk/openai', { openAiOAuth: true, claudeSessionId });
}

it('keeps the ChatGPT plan cache key stable across history changes', () => {
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const first = oauthParams(request(sessionId));
  const next = oauthParams({ ...request(sessionId), messages: [
    { role: 'user' as const, content: 'Inspect the request path again.' },
  ] });

  expect(first.providerOptions?.openai?.promptCacheKey).toBe(claudeSessionPromptCacheKey(sessionId));
  expect(next.providerOptions?.openai?.promptCacheKey).toBe(first.providerOptions?.openai?.promptCacheKey);
  expect(first.headers?.['session-id']).toBeUndefined();
  expect(next.headers?.['session-id']).toBeUndefined();
});

it('separates valid session UUIDs on the same model', () => {
  const first = oauthParams(request('11111111-1111-4111-8111-111111111111'));
  const second = oauthParams(request('22222222-2222-4222-8222-222222222222'));

  expect(first.providerOptions?.openai?.promptCacheKey).not.toBe(second.providerOptions?.openai?.promptCacheKey);
  expect(first.headers?.['session-id']).toBeUndefined();
  expect(second.headers?.['session-id']).toBeUndefined();
});

it('uses the valid body session before the caller header session', () => {
  const bodySession = '11111111-1111-4111-8111-111111111111';
  const headerSession = '22222222-2222-4222-8222-222222222222';
  const params = oauthParams(request(bodySession), headerSession);

  expect(params.providerOptions?.openai?.promptCacheKey).toBe(claudeSessionPromptCacheKey(bodySession));
  expect(params.headers?.['session-id']).toBeUndefined();
});

it('uses the prefix cache key when session metadata is malformed', () => {
  const body = { ...request(), system: 'Use the current instructions.' };
  const fallback = oauthParams(body).providerOptions?.openai?.promptCacheKey;
  const params = oauthParams({ ...body, metadata: { user_id: '{invalid session metadata' } });

  expect(fallback).toEqual(expect.any(String));
  expect(params.providerOptions?.openai?.promptCacheKey).toBe(fallback);
  expect(params.headers?.['session-id']).toBeUndefined();
});

function conversation(overrides: Record<string, unknown> = {}) {
  return {
    model: 'gpt-6.2-astra', system: 'You are a coding assistant.',
    tools: [readTool, searchTool, writeTool],
    messages: [{ role: 'user' as const, content: 'Inspect the request path.' }],
    metadata: { user_id: JSON.stringify({ session_id: mainSession }) },
    ...overrides,
  } as Parameters<typeof translateRequest>[0];
}

function threadOf(body: Parameters<typeof translateRequest>[0]) {
  return oauthParams(body).headers?.['thread-id'];
}

it('sends a hashed conversation thread that hides the raw session', () => {
  const thread = threadOf(conversation());

  expect(thread).toMatch(/^relay-thread-[0-9a-f]{32}$/);
  expect(thread).not.toContain(mainSession);
  expect(thread).not.toBe(claudeSessionPromptCacheKey(mainSession));
});

it('keeps one thread across later turns and tool discovery of the same conversation', () => {
  const later = conversation({ messages: [
    { role: 'user', content: 'Inspect the request path.' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'search-1', name: 'ToolSearch', input: { query: 'write' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'search-1', content: [{ type: 'tool_reference', tool_name: 'Write' }] }] },
    { role: 'assistant', content: 'I found the write tool.' },
    { role: 'user', content: 'Now update the file.' },
  ] });

  expect(threadOf(later)).toBe(threadOf(conversation()));
});

it('ignores the declaration order of the client tools', () => {
  expect(threadOf(conversation({ tools: [writeTool, readTool, searchTool] }))).toBe(threadOf(conversation()));
});

it.each([
  { label: 'system prompt', change: { system: 'You are a search subagent.' } },
  { label: 'declared tool set', change: { tools: [readTool] } },
  { label: 'first user message', change: { messages: [{ role: 'user', content: 'Search the logs for errors.' }] } },
  { label: 'session', change: { metadata: { user_id: JSON.stringify({ session_id: '44444444-4444-4444-8444-444444444444' }) } } },
])('starts a separate thread for a conversation with a different $label', ({ change }) => {
  expect(threadOf(conversation(change))).not.toBe(threadOf(conversation()));
});

const compactionSummary = 'This session continues an earlier conversation. Summary: the request path was inspected.';

it.each([
  { label: 'compaction replaces the first user message with a summary', change: { messages: [
    { role: 'user', content: compactionSummary },
    { role: 'assistant', content: 'I will continue from the summary.' },
    { role: 'user', content: 'Now update the file.' },
  ] } },
  { label: 'the system prompt changes later in the session', change: { system: 'You are a coding assistant. Today is a new day.', messages: [
    { role: 'user', content: 'Inspect the request path.' },
    { role: 'assistant', content: 'I inspected it.' },
    { role: 'user', content: 'Now update the file.' },
  ] } },
])('starts a new thread and keeps the session cache key when $label', ({ change }) => {
  const before = oauthParams(conversation());
  const after = oauthParams(conversation(change));

  expect(after.headers?.['thread-id']).not.toBe(before.headers?.['thread-id']);
  expect(after.providerOptions?.openai?.promptCacheKey).toBe(before.providerOptions?.openai?.promptCacheKey);
});

it('gives two subagents with the same system prompt, tools and first message one shared thread', () => {
  const subagent = { system: 'You are a search subagent.', tools: [readTool],
    messages: [{ role: 'user', content: 'Search the logs for errors.' }] };
  const first = threadOf(conversation(subagent));
  const second = threadOf(conversation({ ...subagent, messages: [
    { role: 'user', content: 'Search the logs for errors.' },
    { role: 'assistant', content: 'Searching now.' },
    { role: 'user', content: 'Continue.' },
  ] }));

  expect(second).toBe(first);
});

it('shares the session cache key between a main conversation and its subagent', () => {
  const main = oauthParams(conversation());
  const subagent = oauthParams(conversation({ system: 'You are a search subagent.', tools: [readTool] }));

  expect([main.providerOptions?.openai?.promptCacheKey, subagent.providerOptions?.openai?.promptCacheKey])
    .toEqual([claudeSessionPromptCacheKey(mainSession), claudeSessionPromptCacheKey(mainSession)]);
});

it('sends no thread header when the request carries no Claude session', () => {
  expect(oauthParams(request()).headers?.['thread-id']).toBeUndefined();
});

it('sends no thread header on a route other than the ChatGPT plan', () => {
  const params = translateRequest(conversation(), '@ai-sdk/openai', { claudeSessionId: mainSession });

  expect(params.headers?.['thread-id']).toBeUndefined();
});
