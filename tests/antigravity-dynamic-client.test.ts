import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAntigravityFetch } from '../src/antigravity/backend.js';
import { fetchAntigravityModels } from '../src/antigravity/models.js';
import { antigravityUserAgent } from '../src/antigravity/client-identity.js';

let fixtureHome: string;
beforeEach(() => {
  fixtureHome = mkdtempSync(join(process.env['HOME']!, 'dynamic-client-'));
  vi.stubEnv('LEVERFRAME_HOME', fixtureHome);
});
afterEach(() => {
  rmSync(fixtureHome, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function account() {
  return { accessToken: 'fixture-access', accountId: 'fixture-account', projectId: 'fixture-project' };
}

// Principle: Prefer output based tests.
it.each(['7.41.2', '8.12.0'])('advertises the configured client release %s', async version => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', version);

  const userAgent = await antigravityUserAgent();

  expect(userAgent).toBe(`antigravity/hub/${version} (aidev_client; os_type=${process.platform}; arch=${process.arch})`);
});

// Principle: Prefer output based tests.
it.each(['7.2.1\r\nAuthorization: injected', 'release-current', '7.2.1 extra'])('rejects invalid client version %j', async version => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', version);

  await expect(antigravityUserAgent()).rejects.toMatchObject({ statusCode: 400 });
});

// Principle: Mock only at the edge.
it('discovers the current release from the official update manifest', async () => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', undefined);
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return new Response('version: 9.17.3\nfiles:\n  - url: release.zip\n');
  };

  const userAgent = await antigravityUserAgent({ fetchImpl });

  expect(userAgent).toBe(`antigravity/hub/9.17.3 (aidev_client; os_type=${process.platform}; arch=${process.arch})`);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml');
  expect(calls[0]?.method).toBe('GET');
});

// Principle: Mock only at the edge.
it('shares an in-flight manifest request across concurrent discovery consumers', async () => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', undefined);
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return new Response('version: 9.18.0\n');
  };

  const identities = await Promise.all([
    antigravityUserAgent({ fetchImpl }), antigravityUserAgent({ fetchImpl }),
  ]);

  expect(identities).toEqual([
    `antigravity/hub/9.18.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})`,
    `antigravity/hub/9.18.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})`,
  ]);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml');
  expect(calls[0]?.method).toBe('GET');
});

// Principle: Mock only at the edge.
it('keeps a shared manifest request alive when one consumer cancels', async () => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', undefined);
  const cancelled = new AbortController();
  const active = new AbortController();
  const calls: Request[] = [];
  let respond: (response: Response) => void = () => {};
  const fetchImpl: typeof fetch = (input, init) => new Promise<Response>((resolve, reject) => {
    calls.push(new Request(input, init));
    respond = resolve;
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  });

  const first = antigravityUserAgent({ fetchImpl, signal: cancelled.signal });
  const second = antigravityUserAgent({ fetchImpl, signal: active.signal });
  const outcomes = Promise.allSettled([first, second]);
  cancelled.abort();
  respond(new Response('version: 9.18.0\n'));
  const settled = await outcomes;

  expect(settled[0]).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
  expect(settled[1]).toEqual({ status: 'fulfilled', value: `antigravity/hub/9.18.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})` });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml');
  expect(calls[0]?.method).toBe('GET');
});

// Principle: Mock only at the edge.
it('reuses a private persisted release cache without another network request', async () => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', undefined);
  const directory = join(fixtureHome, 'antigravity');
  mkdirSync(directory, { mode: 0o700 });
  writeFileSync(join(directory, 'client-version.json'), JSON.stringify({ version: '9.19.0', fetchedAt: Date.now() }), { mode: 0o600 });
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return new Response('version: 9.20.0\n');
  };

  const identity = await antigravityUserAgent({ fetchImpl });

  expect(identity).toBe(`antigravity/hub/9.19.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})`);
  expect(calls).toEqual([]);
});

// Principle: Mock only at the edge.
it.each([-4 * 60 * 60 * 1000, 60 * 60 * 1000])('refreshes a release cache with invalid timestamp offset %s', async offset => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', undefined);
  const directory = join(fixtureHome, 'antigravity');
  mkdirSync(directory, { mode: 0o700 });
  writeFileSync(join(directory, 'client-version.json'), JSON.stringify({ version: '9.19.0', fetchedAt: Date.now() + offset }), { mode: 0o600 });
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return new Response('version: 9.20.0\n');
  };

  const identity = await antigravityUserAgent({ fetchImpl });

  expect(identity).toBe(`antigravity/hub/9.20.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})`);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml');
  expect(calls[0]?.method).toBe('GET');
});

// Principle: Mock only at the edge.
it.each([
  { label: 'missing version', body: 'files:\n  - url: release.zip\n', status: 200, expectedStatus: 502 },
  { label: 'oversized body', body: 'x'.repeat(16_385), status: 200, expectedStatus: 502 },
  { label: 'unavailable service', body: 'unavailable', status: 503, expectedStatus: 503 },
])('rejects a cold manifest with $label', async ({ body, status, expectedStatus }) => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', undefined);
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return new Response(body, { status });
  };

  await expect(antigravityUserAgent({ fetchImpl })).rejects.toMatchObject({ statusCode: expectedStatus });

  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml');
  expect(calls[0]?.method).toBe('GET');
});

function identityForHome(home: string, fetchImpl: typeof fetch) {
  vi.stubEnv('LEVERFRAME_HOME', home);
  return antigravityUserAgent({ fetchImpl });
}

// Principle: Mock only at the edge.
it('keeps persisted client identity caches separate across application homes', async () => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', undefined);
  const firstHome = join(fixtureHome, 'first');
  const secondHome = join(fixtureHome, 'second');
  mkdirSync(join(firstHome, 'antigravity'), { recursive: true, mode: 0o700 });
  writeFileSync(join(firstHome, 'antigravity', 'client-version.json'), JSON.stringify({ version: '9.19.0', fetchedAt: Date.now() }), { mode: 0o600 });
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return new Response('version: 9.20.0\n');
  };

  const identities = await Promise.all([identityForHome(firstHome, fetchImpl), identityForHome(secondHome, fetchImpl)]);

  expect(identities).toEqual([
    `antigravity/hub/9.19.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})`,
    `antigravity/hub/9.20.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})`,
  ]);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml');
  expect(calls[0]?.method).toBe('GET');
});

// Principle: Mock only at the edge.
it('uses the release identity for authenticated discovery', async () => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', '7.41.2');
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return Response.json({ models: { 'gemini-fixture-model': { supportsThinking: true } } });
  };

  const models = await fetchAntigravityModels(account(), { fetchImpl });

  expect(models.map(model => model.id)).toEqual(['gemini-fixture-model']);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels');
  expect(calls[0]?.method).toBe('POST');
  expect(calls[0]?.headers.get('authorization')).toBe('Bearer fixture-access');
  expect(calls[0]?.headers.get('user-agent')).toBe(`antigravity/hub/7.41.2 (aidev_client; os_type=${process.platform}; arch=${process.arch})`);
  expect(await calls[0]?.json()).toEqual({ project: 'fixture-project' });
});

// Principle: Mock only at the edge.
it('uses the same release identity when sending subscription inference', async () => {
  vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', '8.12.0');
  const calls: Request[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return Response.json({ response: { candidates: [{ content: { parts: [{ text: 'Fixture answer.' }] } }] } });
  };
  const request = createAntigravityFetch({ resolveAuth: async () => account(), fetchImpl });

  const response = await request('https://daily-cloudcode-pa.googleapis.com/v1beta/models/gemini-fixture-model:generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-leverframe-antigravity-session': 'fixture-session' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Fixture prompt.' }] }] }),
  });

  expect(await response.json()).toEqual({ candidates: [{ content: { parts: [{ text: 'Fixture answer.' }] } }] });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://daily-cloudcode-pa.googleapis.com/v1internal:generateContent');
  expect(calls[0]?.method).toBe('POST');
  expect(calls[0]?.headers.get('authorization')).toBe('Bearer fixture-access');
  expect(calls[0]?.headers.get('user-agent')).toBe(`antigravity/hub/8.12.0 (aidev_client; os_type=${process.platform}; arch=${process.arch})`);
  expect(await calls[0]?.json()).toMatchObject({
    model: 'gemini-fixture-model', project: 'fixture-project',
    request: { sessionId: 'fixture-session', contents: [{ role: 'user', parts: [{ text: 'Fixture prompt.' }] }] },
  });
});
