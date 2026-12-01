import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { generateText, streamText, type LanguageModel } from 'ai';
import { createAntigravityLanguageModel } from '../src/antigravity/provider.js';
import { translateRequest } from '../src/sdk-request-translation.js';
import { effortProviderOptions, getReasoningCapabilities } from '../src/provider-factory.js';
import { emptyRegistry, saveRegistry } from '../src/registry/io.js';
import type { CachedModel, RegistryProvider } from '../src/registry/types.js';

const { resolveAntigravityAuth } = vi.hoisted(() => ({ resolveAntigravityAuth: vi.fn() }));
vi.mock('../src/antigravity/auth.js', () => ({ resolveAntigravityAuth }));

let fixtureHome: string;
const accountId = 'fixture-oauth-account';
const modelId = 'gemini-fixture-high';
const modelIds = { medium: 'gemini-fixture-medium', high: modelId, xhigh: 'gemini-fixture-xhigh', burst: 'gemini-fixture-burst' };

beforeEach(() => {
  fixtureHome = mkdtempSync(join(process.env['HOME']!, 'antigravity-effort-'));
  vi.stubEnv('LEVERFRAME_HOME', fixtureHome);
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', '7.41.2');
  resolveAntigravityAuth.mockResolvedValue({ accessToken: 'fixture-access', accountId, projectId: 'fixture-project' });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  rmSync(fixtureHome, { recursive: true, force: true });
});

function discoveredModels(): CachedModel[] {
  return Object.entries(modelIds).map(([effort, id]) => ({
    id, upstreamModelId: id, name: id, npm: '@ai-sdk/google', modelFormat: 'cloud-code', reasoning: true,
    supportedReasoningEfforts: Object.keys(modelIds), defaultReasoningEffort: effort, reasoningModelIds: modelIds,
  }));
}

function provider(models = discoveredModels(), owner = accountId): RegistryProvider {
  return {
    id: 'antigravity', templateId: 'antigravity', name: 'Antigravity', enabled: true,
    authType: 'oauth', authRef: 'fixture-auth', addedAt: '2026-12-01T00:00:00Z',
    api: { npm: '@ai-sdk/google', url: 'https://daily-cloudcode-pa.googleapis.com' },
    modelsCache: { fetchedAt: '2026-12-01T00:00:00Z', oauthAccountId: owner, models },
  };
}

function persistProvider(value = provider()) {
  saveRegistry({ ...emptyRegistry(), providers: [value] });
}

async function resolveEffort(effort?: string, expectedAccountId = accountId, registryAccountId?: string) {
  const { resolveAntigravityEffortModel } = await import('../src/antigravity/effort-routing.js');
  return resolveAntigravityEffortModel({ accountId: expectedAccountId, registryAccountId, modelId, effort });
}

function reasoningMetadata() {
  return { providerId: 'antigravity', upstreamModelId: modelId, supportedReasoningEfforts: Object.keys(modelIds), defaultReasoningEffort: 'high' };
}

// Principle: Prefer output based tests.
it('keeps every provider-reported Antigravity effort including a newly introduced label', () => {
  const capabilities = getReasoningCapabilities('@ai-sdk/google', modelId, reasoningMetadata());

  expect(capabilities.levels).toEqual(['medium', 'high', 'xhigh', 'burst']);
});

// Principle: Prefer output based tests.
it.each(['medium', 'xhigh', 'burst'])('routes effort %s through Antigravity options instead of the Google thinking enum', effort => {
  const options = effortProviderOptions('@ai-sdk/google', effort, modelId, reasoningMetadata());

  expect(options).toEqual({ antigravity: { effort } });
});

// Principle: Use real instances of managed dependencies.
it.each(['medium', 'xhigh', 'burst'])('resolves effort %s from the account-owned discovered catalog', async effort => {
  persistProvider();

  const selected = await resolveEffort(effort);

  expect(selected).toBe(modelIds[effort as keyof typeof modelIds]);
});

// Principle: Use real instances of managed dependencies.
it('preserves the original tier when a caller does not select an effort', async () => {
  persistProvider();

  const selected = await resolveEffort();

  expect(selected).toBe(modelId);
});

// Principle: Use real instances of managed dependencies.
it('rejects an effort that the account catalog does not report', async () => {
  persistProvider();

  await expect(resolveEffort('unreported')).rejects.toMatchObject({ statusCode: 400 });
});

// Principle: Use real instances of managed dependencies.
it('rejects a mapping whose target no longer exists in the discovered catalog', async () => {
  persistProvider(provider(discoveredModels().filter(model => model.id !== modelIds.medium)));

  await expect(resolveEffort('medium')).rejects.toMatchObject({ statusCode: 400 });
});

// Principle: Use real instances of managed dependencies.
it('rejects a model mapping discovered by a different subscription account', async () => {
  persistProvider(provider(discoveredModels(), 'foreign-account'));

  await expect(resolveEffort('medium')).rejects.toMatchObject({ statusCode: 409 });
});

// Principle: Use real instances of managed dependencies.
it('resolves effort from an additional account cache owned by the active subscription', async () => {
  const value = provider([], 'primary-account');
  value.accounts = [{
    id: 'fixture-account', enabled: true, authRef: 'oauth:fixture-account',
    modelsCache: { fetchedAt: '2026-12-01T00:00:00Z', oauthAccountId: accountId, models: discoveredModels() },
  }];
  persistProvider(value);

  const selected = await resolveEffort('medium', accountId, 'fixture-account');

  expect(selected).toBe(modelIds.medium);
});

// Principle: Use real instances of managed dependencies.
it('rejects a corrupt mapping into another discovered model group', async () => {
  const models = discoveredModels().map(model => model.id === modelId
    ? { ...model, reasoningModelIds: { ...modelIds, medium: 'gemini-other-medium' } } : model);
  models.push({
    id: 'gemini-other-medium', upstreamModelId: 'gemini-other-medium', name: 'Other fixture model',
    npm: '@ai-sdk/google', modelFormat: 'cloud-code', reasoning: true,
    supportedReasoningEfforts: ['medium', 'high'], defaultReasoningEffort: 'medium',
    reasoningModelIds: { medium: 'gemini-other-medium', high: 'gemini-other-high' },
  });
  persistProvider(provider(models));

  await expect(resolveEffort('medium')).rejects.toMatchObject({ statusCode: 400 });
});

type CapturedRequest = { url: string; headers: Headers; body: Record<string, unknown> };

function upstreamFixture(calls: CapturedRequest[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    calls.push({ url: request.url, headers: request.headers, body: await request.json() as Record<string, unknown> });
    const payload = { response: {
      candidates: [{ content: { role: 'model', parts: [{ text: 'Fixture answer.' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 3, totalTokenCount: 23 },
    } };
    return request.url.includes('streamGenerateContent')
      ? new Response(`data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      : Response.json(payload);
  };
}

async function requestEffort(model: LanguageModel, effort: string, streaming: boolean) {
  const translated = translateRequest({
    model: 'fixture-alias', max_tokens: 100, system: 'Stable fixture instructions.',
    messages: [{ role: 'user', content: 'Stable fixture question.' }], output_config: { effort },
  }, '@ai-sdk/google', { reasoningMetadata: reasoningMetadata(), claudeSessionId: '11111111-1111-4111-8111-111111111111' });
  const options = {
    model, system: translated.instructions, messages: translated.messages,
    providerOptions: translated.providerOptions as Parameters<typeof generateText>[0]['providerOptions'],
    headers: translated.headers, maxRetries: 0,
  };
  return streaming ? await streamText(options).text : (await generateText(options)).text;
}

// Principle: Mock only at the edge.
it.each([false, true])('switches alias effort on one model instance with streaming=%s while retaining session and prompt', async streaming => {
  persistProvider();
  const calls: CapturedRequest[] = [];
  const model = createAntigravityLanguageModel({ modelId, expectedAccountId: accountId, fetchImpl: upstreamFixture(calls) });

  const medium = await requestEffort(model, 'medium', streaming);
  const high = await requestEffort(model, 'high', streaming);

  expect([medium, high]).toEqual(['Fixture answer.', 'Fixture answer.']);
  expect(calls.map(call => call.body.model)).toEqual([modelIds.medium, modelIds.high]);
  expect(calls[0]?.body.request).toEqual(calls[1]?.body.request);
  expect(calls[0]?.body.request).toMatchObject({ sessionId: '11111111-1111-4111-8111-111111111111', contents: [{ role: 'user', parts: [{ text: 'Stable fixture question.' }] }] });
  expect(calls.map(call => call.headers.has('x-leverframe-antigravity-effort'))).toEqual([false, false]);
  expect(resolveAntigravityAuth.mock.calls).toEqual([[accountId, { registryAccountId: undefined }], [accountId, { registryAccountId: undefined }]]);
});
