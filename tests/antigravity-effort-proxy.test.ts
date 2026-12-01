import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { startProxyCatalog, type ProxyRoute } from '../src/proxy.js';
import { emptyRegistry, saveRegistry } from '../src/registry/io.js';
import type { CachedModel } from '../src/registry/types.js';

const { resolveAntigravityAuth, resolveProviderAccountAuth } = vi.hoisted(() => ({ resolveAntigravityAuth: vi.fn(), resolveProviderAccountAuth: vi.fn() }));
vi.mock('../src/antigravity/auth.js', () => ({ resolveAntigravityAuth }));
vi.mock('../src/env.js', async importOriginal => ({ ...await importOriginal<typeof import('../src/env.js')>(), resolveProviderAccountAuth }));

let fixtureHome: string;
const accountId = 'fixture-oauth-account';
const sessionId = '11111111-1111-4111-8111-111111111111';
const tiers = { medium: 'gemini-fixture-medium', high: 'gemini-fixture-high', xhigh: 'gemini-fixture-xhigh' };

beforeEach(() => {
  fixtureHome = mkdtempSync(join(process.env['HOME']!, 'antigravity-effort-proxy-'));
  vi.stubEnv('LEVERFRAME_HOME', fixtureHome);
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', '7.41.2');
  resolveAntigravityAuth.mockResolvedValue({ accessToken: 'fixture-access', accountId, projectId: 'fixture-project' });
  resolveProviderAccountAuth.mockResolvedValue({ apiKey: 'fixture-access', accountId, providerData: { projectId: 'fixture-project' } });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(fixtureHome, { recursive: true, force: true });
});

function persistCatalog() {
  const models: CachedModel[] = Object.entries(tiers).map(([effort, id]) => ({
    id, upstreamModelId: id, name: id, modelFormat: 'cloud-code', npm: '@ai-sdk/google', reasoning: true,
    supportedReasoningEfforts: Object.keys(tiers), defaultReasoningEffort: effort, reasoningModelIds: tiers,
  }));
  saveRegistry({ ...emptyRegistry(), providers: [{
    id: 'antigravity', templateId: 'antigravity', name: 'Antigravity', enabled: true,
    authType: 'oauth', authRef: 'fixture-auth', addedAt: '2026-12-01T00:00:00Z',
    api: { npm: '@ai-sdk/google', url: 'https://daily-cloudcode-pa.googleapis.com' },
    modelsCache: { fetchedAt: '2026-12-01T00:00:00Z', oauthAccountId: accountId, models },
  }] });
}

function route(): ProxyRoute {
  return {
    aliasId: 'leverframe:antigravity:gemini-fixture-high', realModelId: tiers.high, displayName: 'Fixture model',
    upstreamUrl: '', apiKey: '', modelFormat: 'openai', npm: '@ai-sdk/google', providerId: 'antigravity',
    authType: 'oauth', oauthAccountId: accountId, reasoning: true,
    supportedReasoningEfforts: Object.keys(tiers), defaultReasoningEffort: 'high',
  };
}

function sendEffort(port: number, token: string, effort: string, streaming: boolean): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      model: 'fixture-neon', max_tokens: 100, output_config: { effort }, stream: streaming,
      system: 'Stable proxy instructions.', messages: [{ role: 'user', content: 'Stable proxy question.' }],
    });
    const request = http.request({
      hostname: '127.0.0.1', port, path: '/v1/messages', method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), 'x-claude-code-session-id': sessionId },
    }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on('error', reject);
    request.end(payload);
  });
}

function captureSubscription(calls: Array<Record<string, unknown>>): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    calls.push(await request.json() as Record<string, unknown>);
    const payload = { response: {
      candidates: [{ content: { role: 'model', parts: [{ text: 'Fixture answer.' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 3, totalTokenCount: 23 },
    } };
    return request.url.includes('streamGenerateContent')
      ? new Response(`data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      : Response.json(payload);
  };
}

// Principle: Mock only at the edge.
it.each([false, true])('routes a saved alias through medium, high and xhigh with streaming=%s', async streaming => {
  persistCatalog();
  const calls: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', captureSubscription(calls));
  const target = route();
  const proxy = await startProxyCatalog([target], target.aliasId, false, undefined, undefined, [{ name: 'fixture-neon', routeId: target.aliasId }]);

  try {
    const medium = await sendEffort(proxy.port, proxy.token, 'medium', streaming);
    const high = await sendEffort(proxy.port, proxy.token, 'high', streaming);
    const extra = await sendEffort(proxy.port, proxy.token, 'xhigh', streaming);

    expect([medium.status, high.status, extra.status], JSON.stringify({ medium, high, extra, calls })).toEqual([200, 200, 200]);
    expect(calls.map(call => call.model)).toEqual([tiers.medium, tiers.high, tiers.xhigh]);
    expect(calls[0]?.request).toEqual(calls[1]?.request);
    expect(calls[1]?.request).toEqual(calls[2]?.request);
    expect(calls[0]?.request).toMatchObject({ sessionId, contents: [{ role: 'user', parts: [{ text: 'Stable proxy question.' }] }] });
    expect(resolveAntigravityAuth.mock.calls).toEqual(Array.from({ length: 3 }, () => [accountId, { registryAccountId: 'default' }]));
    expect(resolveProviderAccountAuth.mock.calls).toEqual(Array.from({ length: 3 }, () => ['antigravity', expect.objectContaining({ id: 'default', authRef: 'fixture-auth' })]));
  } finally { await proxy.close(); }
});
