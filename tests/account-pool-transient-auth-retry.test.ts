import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { _credentialStoreInternals } from '../src/credential-store.js';
import { getProvidersPath } from '../src/paths.js';
import { startProxyCatalog, type ProxyRoute } from '../src/proxy.js';
import { saveRegistry } from '../src/registry/io.js';
import { forwardSdkFetchToLocal, startOpenAiUpstream } from './fixtures/account-pool-proxy.js';
import { planCredential } from './fixtures/chatgpt-plan-credential.js';

const transientMessage = 'authentication failed (status=503): {"error":"Too many concurrent requests"}';
const accountRef = 'keyring:oauth:provider:openai-chatgpt-plan';
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'leverframe-transient-auth-retry-'));
  vi.stubEnv('LEVERFRAME_HOME', home);
  const keyring = new Map([[accountRef.slice('keyring:'.length), JSON.stringify(planCredential('retry-access', 'retry'))]]);
  vi.spyOn(_credentialStoreInternals, 'keyringOperation').mockImplementation(async input => {
    if (input.operation === 'read' || input.operation === 'peek') return { ok: true, value: keyring.get(input.account) ?? null };
    if (input.operation === 'write') keyring.set(input.account, input.value);
    return { ok: true, value: null };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function configureAccount() {
  saveRegistry({ schemaVersion: 1, providers: [{
    id: 'openai-chatgpt-plan', templateId: 'openai-chatgpt-plan', name: 'ChatGPT retry fixture', enabled: true,
    authType: 'oauth', authRef: accountRef, api: {}, addedAt: '2026-11-19',
    accounts: [{ id: 'only', authRef: accountRef, enabled: true }],
  }] });
  expect(getProvidersPath().startsWith(home)).toBe(true);
}

async function retryFixture(message: string) {
  configureAccount();
  const upstream = await startOpenAiUpstream();
  onTestFinished(() => upstream.close());
  const attempts: Array<{ url: string; method: string; body: string; headers: Record<string, string> }> = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = await request.clone().text();
    attempts.push({ url: request.url, method: request.method, body, headers: Object.fromEntries(request.headers) });
    if (attempts.length === 1) return Response.json({ error: { message, type: 'authentication_error' } }, { status: 401 });
    return forwardSdkFetchToLocal(request, undefined, upstream.port);
  });
  const route: ProxyRoute = {
    aliasId: 'openai-chatgpt-plan__gpt-6.2-astra', realModelId: 'gpt-6.2-astra', displayName: 'ChatGPT retry fixture',
    upstreamUrl: '', apiKey: '', modelFormat: 'openai', npm: '@ai-sdk/openai',
    providerId: 'openai-chatgpt-plan', authType: 'oauth',
  };
  const proxy = await startProxyCatalog([route], route.aliasId, false);
  onTestFinished(() => proxy.close());
  return { proxy, attempts, model: route.aliasId };
}

function postMessages(fixture: Awaited<ReturnType<typeof retryFixture>>) {
  const sessionId = randomUUID();
  const prefix = `Keep this cacheable instruction unchanged: ${randomUUID()}.`;
  const payload = JSON.stringify({ model: fixture.model, max_tokens: 20, stream: false,
    system: [{ type: 'text', text: `You are Claude Code, Anthropic's official CLI for Claude.\n${prefix}`,
      cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages: [{ role: 'user', content: 'Reply accepted' }] });
  const response = new Promise<{ status: number; body: string }>((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port: fixture.proxy.port, path: '/v1/messages', method: 'POST',
      headers: { Authorization: `Bearer ${fixture.proxy.token}`, 'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload), 'X-Claude-Code-Session-Id': sessionId } }, incoming => {
      const chunks: Buffer[] = [];
      incoming.on('data', chunk => chunks.push(Buffer.from(chunk)));
      incoming.once('end', () => resolve({ status: incoming.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      incoming.once('error', reject);
    });
    request.once('error', reject);
    request.end(payload);
  });
  return { response, prefix };
}

it('retries a transient ChatGPT plan authentication outage with an unchanged neutral cacheable request', async () => {
  const fixture = await retryFixture(transientMessage);

  const { response, prefix } = postMessages(fixture);
  const result = await response;

  expect(result.status, result.body).toBe(200);
  expect(fixture.attempts).toHaveLength(2);
  expect(fixture.attempts[1]).toEqual(fixture.attempts[0]);
  expect(fixture.attempts[0]?.url).toBe('https://chatgpt.com/backend-api/codex/responses');
  expect(fixture.attempts[0]?.body).not.toContain('Claude Code');
  expect(fixture.attempts[0]?.body).toContain(prefix);
  expect(fixture.attempts[0]?.headers['session-id']).toBe(JSON.parse(fixture.attempts[0]?.body ?? '{}').prompt_cache_key);
}, 10_000);

it('returns a genuine ChatGPT plan credential rejection without a retry', async () => {
  const fixture = await retryFixture('invalid token');

  const { response } = postMessages(fixture);
  const result = await response;

  expect(result.status).toBe(401);
  expect(fixture.attempts).toHaveLength(1);
});
