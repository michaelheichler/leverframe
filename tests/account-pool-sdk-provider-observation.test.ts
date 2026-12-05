import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { APICallError } from 'ai';
import { reserveAccount, type ReserveResult } from '../src/account-pool.js';
import { createAgyLanguageModel } from '../src/antigravity-cli/provider.js';
import { AgyThreads } from '../src/antigravity-cli/threads.js';
import { AGY_AUTH_REQUIRED_CODE, AGY_PROVIDER_ID, AgyError } from '../src/antigravity-cli/types.js';
import { AntigravityError } from '../src/antigravity/types.js';
import { savePreferences } from '../src/config.js';
import type { ProxyRoute } from '../src/proxy.js';
import { saveRegistry } from '../src/registry/io.js';
import { fakeAgyProcess } from './fixtures/antigravity-cli-fake.js';

const sdkMocks = vi.hoisted(() => ({ stream: vi.fn(), createModel: vi.fn() }));

vi.mock('../src/sdk-adapter.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/sdk-adapter.js')>(),
  streamAnthropicResponse: sdkMocks.stream,
}));
vi.mock('../src/provider-factory.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/provider-factory.js')>(),
  createLanguageModel: sdkMocks.createModel,
}));
vi.mock('../src/registry/url-security.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/registry/url-security.js')>(),
  revalidateCustomEndpointUrl: vi.fn(async (url: string) => ({ ok: true, normalizedUrl: url })),
}));

import { startProxyCatalog as startProxy } from '../src/proxy.js';

const previousHome = process.env.LEVERFRAME_HOME;
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'leverframe-sdk-provider-observation-'));
  vi.stubEnv('LEVERFRAME_HOME', home);
  vi.stubEnv('KIMI_ALPHA_FIXTURE', 'kimi-alpha-key');
  vi.stubEnv('KIMI_BETA_FIXTURE', 'kimi-beta-key');
  vi.stubEnv('ROUTE_SNAPSHOT_FIXTURE', 'route-snapshot-key');
  sdkMocks.stream.mockReset();
  sdkMocks.createModel.mockReset().mockResolvedValue({});
  savePreferences({ accountPoolBalancing: false, accountPoolFailover: true });
  saveRegistry({ schemaVersion: 1, providers: [{
    id: 'kimi', templateId: 'kimi', name: 'Kimi', enabled: true, authType: 'api',
    authRef: 'env:KIMI_ALPHA_FIXTURE', api: { npm: '@ai-sdk/openai-compatible' }, addedAt: '2026-11-02',
    accounts: [
      { id: 'alpha', authRef: 'env:KIMI_ALPHA_FIXTURE', enabled: true },
      { id: 'beta', authRef: 'env:KIMI_BETA_FIXTURE', enabled: true },
    ],
  }] });
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.LEVERFRAME_HOME;
  else process.env.LEVERFRAME_HOME = previousHome;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function kimiRoute(): ProxyRoute {
  return {
    aliasId: 'leverframe:kimi:model-fixture', realModelId: 'model-fixture',
    displayName: 'Kimi model', upstreamUrl: '', apiKey: process.env.ROUTE_SNAPSHOT_FIXTURE ?? '',
    modelFormat: 'openai', npm: '@ai-sdk/openai-compatible', baseURL: 'https://api.kimi.example/v1',
    providerId: 'kimi', authType: 'api',
  };
}

function postStream(port: number, token: string, model: string): Promise<{ status: number; body: string }> {
  const payload = JSON.stringify({ model, max_tokens: 20, messages: [{ role: 'user', content: 'fixture' }], stream: true });
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port, path: '/v1/messages', method: 'POST', headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload),
    } }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    request.end(payload);
  });
}

function throttleAfterPartialOutput(): APICallError {
  return new APICallError({
    message: 'Provider rate limit reached after partial output.',
    url: 'https://api.kimi.example/v1/chat/completions', requestBodyValues: {}, statusCode: 429,
    responseBody: JSON.stringify({ error: { type: 'rate_limit_error', message: 'rate limited' } }), isRetryable: false,
  });
}

// Principle: Observable behavior is an operation or a state that helps a client reach one of its goals.
it('records post-header quota failure under the selected API provider without replaying output', async () => {
  const route = kimiRoute();
  sdkMocks.stream.mockImplementationOnce(async (...args: unknown[]) => {
    const writeChunk = args[3] as (chunk: string) => void;
    writeChunk('event: message_start\ndata: {"type":"message_start"}\n\n');
    throw throttleAfterPartialOutput();
  });
  const proxy = await startProxy([route], route.aliasId, false);

  try {
    const response = await postStream(proxy.port, proxy.token, route.aliasId);
    const modelOptions = sdkMocks.createModel.mock.calls[0]?.[0] as {
      apiKey: string; providerData?: Record<string, unknown>;
    };
    const next = await reserveAccount({
      pool: { providerId: 'kimi', modelId: route.realModelId, billingType: 'api' },
      accounts: [{ id: 'alpha', enabled: true }, { id: 'beta', enabled: true }],
      balancing: false, now: Date.now(),
    });

    expect(response.status, response.body).toBe(200);
    expect(response.body).toContain('message_start');
    expect(sdkMocks.stream).toHaveBeenCalledTimes(1);
    expect(sdkMocks.createModel).toHaveBeenCalledTimes(1);
    expect(modelOptions).toMatchObject({ apiKey: process.env.KIMI_ALPHA_FIXTURE, providerData: { leverframeAccountId: 'alpha' } });
    expect(next).toMatchObject({ kind: 'reserved', reservation: { accountId: 'beta' } });
  } finally {
    await proxy.close();
  }
});

const MESSAGE_START = 'event: message_start\ndata: {"type":"message_start"}\n\n';
const OUTPUT_TIMINGS = [
  { timing: 'before any output', chunks: [] as string[] },
  { timing: 'after output started', chunks: [MESSAGE_START] },
];

function poolStatePath(): string {
  return join(home, 'account-pool-state.json');
}

function agyRoute(): ProxyRoute {
  return {
    aliasId: `leverframe:${AGY_PROVIDER_ID}:model-fixture`, realModelId: 'model-fixture',
    displayName: 'agy model', upstreamUrl: '', apiKey: process.env.ROUTE_SNAPSHOT_FIXTURE ?? '',
    modelFormat: 'openai', npm: '@ai-sdk/google', baseURL: 'https://antigravity.google',
    providerId: AGY_PROVIDER_ID, authType: 'none',
  };
}

function saveAgyProvider(): void {
  saveRegistry({ schemaVersion: 1, providers: [{
    id: AGY_PROVIDER_ID, templateId: AGY_PROVIDER_ID, name: 'Antigravity CLI', enabled: true, authType: 'none',
    authRef: 'none:anonymous', api: { npm: '@ai-sdk/google', url: 'https://antigravity.google' }, addedAt: '2026-12-01',
    accounts: [{ id: 'default', authRef: 'none:anonymous', enabled: true }],
  }] });
}

function failStreamWith(chunks: string[], error: Error): void {
  sdkMocks.stream.mockImplementationOnce(async (...args: unknown[]) => {
    const writeChunk = args[3] as (chunk: string) => void;
    chunks.forEach(chunk => writeChunk(chunk));
    throw error;
  });
}

async function sendThroughProxy(route: ProxyRoute): Promise<void> {
  const proxy = await startProxy([route], route.aliasId, false);
  try {
    await postStream(proxy.port, proxy.token, route.aliasId);
  } finally {
    await proxy.close();
  }
}

function nextAgyReservation(): Promise<ReserveResult> {
  return reserveAccount({
    pool: { providerId: AGY_PROVIDER_ID, modelId: 'model-fixture', billingType: 'api' },
    accounts: [{ id: 'default', enabled: true }], balancing: false, now: Date.now(), statePath: poolStatePath(),
  });
}

// Principle: Use a parameterized test for several inputs.
it.each(OUTPUT_TIMINGS)('keeps the agy account open after a 429 without a reset $timing', async ({ chunks }) => {
  saveAgyProvider();
  failStreamWith(chunks, new AntigravityError('quota', 429, 'RESOURCE_EXHAUSTED'));
  await sendThroughProxy(agyRoute());

  const next = await nextAgyReservation();

  expect(next).toMatchObject({ kind: 'reserved', reservation: { accountId: 'default' } });
  expect(next).not.toMatchObject({ probe: true });
});

// Principle: Use a parameterized test for several inputs.
it.each(OUTPUT_TIMINGS)('withholds the agy account after a 429 that carries a reset $timing', async ({ chunks }) => {
  saveAgyProvider();
  failStreamWith(chunks, new AntigravityError('quota', 429, 'RESOURCE_EXHAUSTED', 60_000));
  await sendThroughProxy(agyRoute());

  const next = await nextAgyReservation();

  expect(next).toMatchObject({ kind: 'exhausted', reason: 'capacity_unavailable' });
});

// Principle: Act, then check the state of the system under test or its collaborators through the public API.
it('withholds another provider account after a 429 without a reset before any output', async () => {
  failStreamWith([], throttleAfterPartialOutput());
  sdkMocks.stream.mockImplementationOnce(async () => undefined);
  await sendThroughProxy(kimiRoute());

  const next = await reserveAccount({
    pool: { providerId: 'kimi', modelId: 'model-fixture', billingType: 'api' },
    accounts: [{ id: 'alpha', enabled: true }, { id: 'beta', enabled: true }],
    balancing: false, now: Date.now(), statePath: poolStatePath(),
  });

  expect(next).toMatchObject({ kind: 'reserved', reservation: { accountId: 'beta' } });
});

async function agySignInFailure(): Promise<Error> {
  const agy = fakeAgyProcess(undefined, { 'session/new': [new AgyError('Authentication required', AGY_AUTH_REQUIRED_CODE)] });
  const model = createAgyLanguageModel('model-fixture', new AgyThreads(agy.start));
  const { stream } = await model.doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'fixture' }] }] });
  return stream.pipeTo(new WritableStream()).catch((failure: unknown) => failure) as Promise<Error>;
}

// Principle: Act, then check the state of the system under test or its collaborators through the public API.
it('keeps the agy account open after agy reports a missing sign-in', async () => {
  saveAgyProvider();
  failStreamWith([], await agySignInFailure());
  await sendThroughProxy(agyRoute());

  const next = await nextAgyReservation();

  expect(next).toMatchObject({ kind: 'reserved', reservation: { accountId: 'default' } });
  expect(next).not.toMatchObject({ probe: true });
});

function rejectedCredentials(): APICallError {
  return new APICallError({
    message: 'Invalid API key.', url: 'https://api.kimi.example/v1/chat/completions', requestBodyValues: {}, statusCode: 401,
    responseBody: JSON.stringify({ error: { type: 'authentication_error', message: 'invalid api key' } }), isRetryable: false,
  });
}

// Principle: Act, then check the state of the system under test or its collaborators through the public API.
it('withholds another provider account after its credentials are rejected', async () => {
  failStreamWith([], rejectedCredentials());
  sdkMocks.stream.mockImplementationOnce(async () => undefined);
  await sendThroughProxy(kimiRoute());

  const next = await reserveAccount({
    pool: { providerId: 'kimi', modelId: 'model-fixture', billingType: 'api' },
    accounts: [{ id: 'alpha', enabled: true }, { id: 'beta', enabled: true }],
    balancing: false, now: Date.now(), statePath: poolStatePath(),
  });

  expect(next).toMatchObject({ kind: 'reserved', reservation: { accountId: 'beta' } });
});
