import { dirname } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { savePreferences } from '../src/config.js';
import * as store from '../src/credential-store.js';
import * as auth from '../src/env.js';
import { getConfigPath, getProvidersPath } from '../src/paths.js';
import { emptyRegistry, loadRegistry, saveRegistry } from '../src/registry/io.js';
import { refreshProviderModels } from '../src/registry/refresh-models.js';
import { planAccountId, planCredential } from './fixtures/chatgpt-plan-credential.js';

const providerId = 'openai-chatgpt-plan';
const primaryRef = 'keyring:oauth:provider:openai-chatgpt-plan';
const accountRef = primaryRef + ':secondary';
const issued = crypto.randomUUID();
const renewed = crypto.randomUUID();
const accountId = planAccountId('secondary');
const signInCommand = `leverframe providers auth ${providerId}`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function savePlanAccounts(layout: 'single' | 'multiple') {
  const registry = emptyRegistry();
  const timestamp = new Date().toISOString();
  const cached = { id: 'cached', name: 'Cached', upstreamModelId: 'cached', modelFormat: 'openai' as const };
  registry.providers.push({
    id: providerId, templateId: providerId, name: 'ChatGPT', enabled: true, addedAt: timestamp,
    authType: 'oauth', api: { npm: '@ai-sdk/openai', url: '' },
    authRef: layout === 'single' ? accountRef : primaryRef,
    modelsCache: { fetchedAt: timestamp, models: [cached] },
    accounts: layout === 'single' ? undefined : [
      { id: 'primary', enabled: false, authRef: primaryRef },
      { id: 'secondary', enabled: true, authRef: accountRef, modelsCache: { fetchedAt: timestamp, models: [cached] } },
    ],
  });
  expect(dirname(getProvidersPath())).toBe(process.env['LEVERFRAME_TEST_HOME']);
  saveRegistry(registry);
}

function prepareDiscovery(status: number, retryStatus: number, layout: 'single' | 'multiple' = 'multiple') {
  savePlanAccounts(layout);
  const credential = JSON.stringify(planCredential(issued, 'secondary'));
  vi.spyOn(store, 'readStoredCredential').mockImplementation(async account =>
    'keyring:' + account === accountRef ? credential : null);
  const refresh = vi.spyOn(auth, 'resolveProviderCredential').mockResolvedValue(renewed);
  const upstream = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: { code: 'token_expired' } }, { status }))
    .mockResolvedValueOnce(Response.json({ models: [{ slug: 'live', visibility: 'list' }] }, { status: retryStatus }))
    .mockRejectedValue(new Error('Unexpected discovery request'));
  vi.stubGlobal('fetch', upstream);
  return { refresh, upstream };
}

function cachedIds() {
  const account = loadRegistry().providers[0]?.accounts?.find(entry => entry.id === 'secondary');
  return account?.modelsCache?.models.map(model => model.id);
}

function planCatalogWithHiddenModels() {
  const hidden = { visibility: 'hide', supported_in_api: true };
  return Response.json({ models: [
    { slug: 'listed', visibility: 'list' },
    { slug: 'gpt-5.6-sol', ...hidden },
    { slug: 'gpt-5.6-sol-preview', ...hidden },
    { slug: 'account-pick', ...hidden },
    { slug: 'other-account', ...hidden },
    { slug: 'other-provider', ...hidden },
    { slug: 'unsupported', visibility: 'hide', supported_in_api: false },
    { slug: 'unknown-support', visibility: 'hide' },
  ] });
}

// Principle: Use real instances of managed dependencies.
it('keeps listed models and only exact API-supported hidden ChatGPT favorites', async ({ onTestFinished }) => {
  savePlanAccounts('multiple');
  expect(dirname(getConfigPath())).toBe(process.env['LEVERFRAME_TEST_HOME']);
  savePreferences({ favoriteModels: [
    { providerId, modelId: 'gpt-5.6-sol' },
    { providerId, modelId: 'account-pick@secondary' },
    { providerId, modelId: 'other-account@primary' },
    { providerId, modelId: 'unsupported' },
    { providerId, modelId: 'unknown-support' },
    { providerId, modelId: 'cached' },
    { providerId: 'openai', modelId: 'other-provider' },
  ] });
  onTestFinished(() => savePreferences({ favoriteModels: [] }));
  vi.spyOn(store, 'readStoredCredential').mockResolvedValue(JSON.stringify(planCredential(issued, 'secondary')));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(planCatalogWithHiddenModels()));

  const result = await refreshProviderModels(providerId, null);

  expect(result).toMatchObject({ ok: true, modelSource: 'live', modelCount: 3 });
  expect(cachedIds()?.sort()).toEqual(['account-pick', 'gpt-5.6-sol', 'listed']);
});

// Principle: Verify interactions at the outer edge of the system.
it('renews only the rejected ChatGPT account and publishes its live catalog', async () => {
  const { refresh, upstream } = prepareDiscovery(401, 200);

  const result = await refreshProviderModels(providerId, null);

  expect(result).toMatchObject({ ok: true, modelSource: 'live', modelCount: 1 });
  expect(refresh.mock.calls).toEqual([[providerId, accountRef, undefined, { rejectedAccessToken: issued }]]);
  expect(upstream.mock.calls.map(([, options]) => {
    const headers = new Headers(options?.headers);
    return [headers.get('authorization'), headers.get('chatgpt-account-id')];
  })).toEqual([[`Bearer ${issued}`, accountId], [`Bearer ${renewed}`, accountId]]);
  expect(cachedIds()).toEqual(['live']);
});

// Principle: Confirm that no other calls happened.
it('stops after the second 401 and keeps the previous ChatGPT catalog', async () => {
  const { refresh, upstream } = prepareDiscovery(401, 401);

  const result = await refreshProviderModels(providerId, null);

  expect(result).toMatchObject({ ok: false, modelSource: 'cache' });
  expect(refresh.mock.calls).toEqual([[providerId, accountRef, undefined, { rejectedAccessToken: issued }]]);
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(result.accountResults?.[0]?.reason).toContain(signInCommand);
  expect(cachedIds()).toEqual(['cached']);
});

// Principle: Stay on the public API.
it('reports failed ChatGPT renewal without revealing private exception details', async () => {
  const { refresh, upstream } = prepareDiscovery(401, 200, 'single');
  const privateDetail = crypto.randomUUID();
  refresh.mockRejectedValue(new Error(privateDetail));

  const result = await refreshProviderModels(providerId, issued);

  expect(result).toMatchObject({ ok: false, failureKind: 'authentication', modelSource: 'cache' });
  expect(result.reason).toContain(signInCommand);
  expect(refresh.mock.calls).toEqual([[providerId, accountRef, undefined, { rejectedAccessToken: issued }]]);
  expect(upstream).toHaveBeenCalledTimes(1);
  const provider = loadRegistry().providers[0];
  expect(provider?.modelsCache?.models.map(model => model.id)).toEqual(['cached']);
  expect(JSON.stringify({ result, provider })).not.toContain(privateDetail);
});

// Principle: Use a parameterized test for several inputs.
it.each([null, issued])('avoids replay when renewal returns no usable replacement (%s)', async replacement => {
  const { refresh, upstream } = prepareDiscovery(401, 200);
  refresh.mockResolvedValue(replacement);

  const result = await refreshProviderModels(providerId, null);

  expect(result).toMatchObject({ ok: false, modelSource: 'cache' });
  expect(refresh.mock.calls).toEqual([[providerId, accountRef, undefined, { rejectedAccessToken: issued }]]);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(cachedIds()).toEqual(['cached']);
});

// Principle: Use a parameterized test for several inputs.
it.each([403, 429, 503])('keeps the catalog without renewing credentials on HTTP %i', async status => {
  const { refresh, upstream } = prepareDiscovery(status, 200);

  const result = await refreshProviderModels(providerId, null);

  expect(result).toMatchObject({ ok: false, modelSource: 'cache' });
  expect(refresh).not.toHaveBeenCalled();
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(cachedIds()).toEqual(['cached']);
});
