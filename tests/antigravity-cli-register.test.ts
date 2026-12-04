import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addAgyProvider, refreshAgyProviderModels } from '../src/antigravity-cli/register.js';
import { AGY_PROVIDER_ID, AgyError } from '../src/antigravity-cli/types.js';
import { getProvidersPath } from '../src/paths.js';
import { emptyRegistry, loadRegistry, saveRegistry } from '../src/registry/io.js';
import type { CachedModel, RegistryProvider } from '../src/registry/types.js';

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'leverframe-agy-register-'));
  vi.stubEnv('LEVERFRAME_HOME', home);
  expect(dirname(getProvidersPath())).toBe(home);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function model(id: string): CachedModel {
  return {
    id, upstreamModelId: id, name: `Model ${id}`, modelFormat: 'cloud-code', contextWindowUnconfirmed: true,
    reasoning: true, supportedReasoningEfforts: ['low', 'ludicrous'], defaultReasoningEffort: 'ludicrous',
  };
}

function savedProvider(fetchedAt: string, models: CachedModel[]): RegistryProvider {
  const provider: RegistryProvider = {
    id: AGY_PROVIDER_ID, templateId: AGY_PROVIDER_ID, name: 'Antigravity CLI', enabled: true,
    authRef: 'none:anonymous', authType: 'none', api: { npm: '@ai-sdk/google' }, addedAt: '2026-12-01T00:00:00.000Z',
    modelsCache: { fetchedAt, models },
  };
  saveRegistry({ ...emptyRegistry(), providers: [provider] });
  return provider;
}

const savedModels = () => loadRegistry().providers.map(provider => provider.modelsCache?.models);

describe('adding the agy provider', () => {
  // Principle: Use real instances of managed dependencies.
  it('saves it without credentials and with the models agy reported', async () => {
    const result = await addAgyProvider(async () => [model('neon'), model('zz/quasar:9')]);

    expect(result).toEqual({ modelCount: 2 });
    expect(loadRegistry().providers).toMatchObject([{ id: AGY_PROVIDER_ID, enabled: true, authType: 'none' }]);
    expect(savedModels()).toEqual([[model('neon'), model('zz/quasar:9')]]);
  });

  // Principle: Use real instances of managed dependencies.
  it('refuses a second provider and keeps the first one', async () => {
    savedProvider('2026-12-01T00:00:00.000Z', [model('neon')]);

    const secondAdd = addAgyProvider(async () => [model('carbon')]);

    await expect(secondAdd).rejects.toBeInstanceOf(AgyError);
    expect(savedModels()).toEqual([[model('neon')]]);
  });
});

describe('refreshing the agy models', () => {
  // Principle: Use real instances of managed dependencies.
  it.each([{ trigger: 'manual', scheduled: false }, { trigger: 'scheduled', scheduled: true }])('replaces the cache with the changed list on a $trigger refresh', async ({ scheduled }) => {
    const provider = savedProvider('2026-12-01T00:00:00.000Z', [model('neon'), model('carbon')]);

    const result = await refreshAgyProviderModels(provider, scheduled, async () => [model('hydrogen')]);

    expect(result).toMatchObject({ ok: true, modelSource: 'live', modelCount: 1 });
    expect(savedModels()).toEqual([[model('hydrogen')]]);
  });

  // Principle: Use real instances of managed dependencies.
  it('keeps a newer cache that appeared during a scheduled refresh', async () => {
    const provider = savedProvider('2026-12-01T00:00:00.000Z', [model('neon')]);

    const result = await refreshAgyProviderModels(provider, true, async () => {
      savedProvider('2026-12-02T00:00:00.000Z', [model('carbon')]);
      return [model('hydrogen')];
    });

    expect(result).toMatchObject({ ok: true, skipped: true });
    expect(savedModels()).toEqual([[model('carbon')]]);
  });

  // Principle: Use real instances of managed dependencies.
  it('keeps the old models when discovery fails', async () => {
    const provider = savedProvider('2026-12-01T00:00:00.000Z', [model('neon')]);

    const result = await refreshAgyProviderModels(provider, false, async () => { throw new AgyError('not signed in'); });

    expect(result).toMatchObject({ ok: false });
    expect(savedModels()).toEqual([[model('neon')]]);
  });
});
