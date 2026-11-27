import { setImmediate } from 'node:timers/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { getProvidersPath } from '../src/paths.js';
import { loadRegistry, saveRegistry } from '../src/registry/io.js';
import { PRICING_API_URL } from '../src/registry/pricing.js';
import { refreshAllProviderModels } from '../src/registry/refresh-models.js';
import type { RegistryProvider } from '../src/registry/types.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function provider(id: string): RegistryProvider {
  return {
    id, name: id, templateId: 'openai', authType: 'api', enabled: true,
    authRef: `env:${id.toUpperCase()}_KEY`,
    api: { npm: '@ai-sdk/openai' }, addedAt: '2026-11-19T00:00:00Z',
  };
}

function modelList(id: string): Response {
  return Response.json({ data: [{ id: `${id}-model` }] });
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(complete => { resolve = complete; });
  return { promise, resolve };
}

function holdCatalogResponses(ids: string[]) {
  const requests: string[] = [];
  const responses = new Map(ids.map(id => [id, deferredResponse()]));
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (input === PRICING_API_URL) return new Response(null, { status: 503 });
    const id = new Headers(init?.headers).get('authorization')?.replace(/^Bearer fixture-/, '');
    const pending = responses.get(id ?? '');
    if (input !== 'https://api.openai.com/v1/models' || !id || !pending) {
      throw new Error('Unexpected catalog request.');
    }
    requests.push(id);
    return pending.promise;
  });
  return { requests, responses };
}

it('refreshes independent provider catalogs with bounded concurrency and keeps registry order', async () => {
  const ids = ['fixture-one', 'fixture-two', 'fixture-three', 'fixture-four'];
  expect(getProvidersPath()).toBe(join(process.env.LEVERFRAME_TEST_HOME!, 'providers.json'));
  saveRegistry({ schemaVersion: 1, providers: ids.map(provider) });
  const { requests, responses } = holdCatalogResponses(ids);

  const refresh = refreshAllProviderModels(async entry => `fixture-${entry.id}`);
  await setImmediate();
  const firstRequests = [...requests];
  responses.get('fixture-three')!.resolve(modelList('fixture-three'));
  await setImmediate();
  const nextRequests = [...requests];
  responses.get('fixture-four')!.resolve(modelList('fixture-four'));
  responses.get('fixture-two')!.resolve(new Response(null, { status: 503 }));
  responses.get('fixture-one')!.resolve(modelList('fixture-one'));

  const { refreshed } = await refresh;
  expect(firstRequests).toEqual(['fixture-one', 'fixture-two', 'fixture-three']);
  expect(nextRequests).toEqual(ids);
  expect(requests).toEqual(ids);
  expect(refreshed.map(({ id, ok, modelSource }) => [id, ok, modelSource])).toEqual([
    ['fixture-one', true, 'live'],
    ['fixture-two', false, undefined],
    ['fixture-three', true, 'live'],
    ['fixture-four', true, 'live'],
  ]);
  expect(loadRegistry().providers.map(entry => entry.modelsCache?.models[0]?.id)).toEqual([
    'fixture-one-model', undefined, 'fixture-three-model', 'fixture-four-model',
  ]);
});

// Principle: Act, then check the state of the system under test or its collaborators through the public API.
it('preserves the previously verified account catalog and its eligibility when a scheduled refresh fails', async () => {
  const fixture = provider('fixture-account-refresh');
  const modelsCache = {
    fetchedAt: '2001-01-01T00:00:00.000Z',
    models: [{ id: 'fixture-model', upstreamModelId: 'fixture-model', name: 'Fixture model',
      modelFormat: 'openai' as const, supportedReasoningEfforts: ['low'] }],
  };
  const authRef = 'env:LEVERFRAME_TEST_ACCOUNT_REFRESH';
  vi.stubEnv('LEVERFRAME_TEST_ACCOUNT_REFRESH', 'fixture-account-key');
  expect(getProvidersPath()).toBe(join(process.env.LEVERFRAME_TEST_HOME!, 'providers.json'));
  saveRegistry({
    schemaVersion: 1,
    providers: [{
      ...fixture, authRef, modelsCache,
      accounts: [{ id: 'selected', name: 'Fixture account', enabled: true, authRef, modelsCache }],
    }],
  });
  const fetch = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetch);

  const { refreshed } = await refreshAllProviderModels(async () => 'fixture-account-key', {
    providerIds: new Set([fixture.id]), maxAgeMs: 60_000,
  });

  expect(fetch.mock.calls).toEqual([[
    'https://api.openai.com/v1/models',
    expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer fixture-account-key' }) }),
  ]]);
  expect(refreshed).toMatchObject([{ id: fixture.id, ok: false }]);
  const account = loadRegistry().providers[0]?.accounts?.[0];
  expect(account?.modelsCache).toEqual(modelsCache);
  expect(account).not.toHaveProperty('modelDiscoveryError');
});
