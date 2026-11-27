import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { CachedModel } from '../src/registry/types.js';

type Deferred = { resolve: (models: CachedModel[]) => void };

const fetches = vi.hoisted(() => ({ pending: [] as Deferred[] }));

vi.mock('../src/antigravity/auth.js', () => ({
  resolveAntigravityAuth: vi.fn(async () => ({ accessToken: 'token', accountId: 'google-1', projectId: 'project-1' })),
}));

vi.mock('../src/antigravity/models.js', () => ({
  fetchAntigravityModels: vi.fn(() => new Promise<CachedModel[]>(resolve => { fetches.pending.push({ resolve }); })),
}));

const { loadRegistry, saveRegistry } = await import('../src/registry/io.js');
const { refreshProviderModels } = await import('../src/registry/refresh-models.js');

let home: string;

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'leverframe-antigravity-race-'));
  vi.stubEnv('LEVERFRAME_HOME', home);
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  fetches.pending.length = 0;
  saveRegistry({
    schemaVersion: 1,
    providers: [{
      id: 'antigravity', templateId: 'antigravity', name: 'Google Antigravity', enabled: true,
      authType: 'oauth', authRef: 'oauth:antigravity', api: {}, addedAt: '2026-11-01',
    }],
  });
});

function model(id: string): CachedModel {
  return { id, name: id, upstreamModelId: id, modelFormat: 'cloud-code' };
}

async function fetchStarted(count: number): Promise<Deferred> {
  await vi.waitFor(() => expect(fetches.pending).toHaveLength(count));
  return fetches.pending[count - 1];
}

function savedModelIds(): string[] | undefined {
  return loadRegistry().providers[0].modelsCache?.models.map(entry => entry.id);
}

describe('Antigravity refresh races', () => {
  // Principle: That makes it a managed dependency, so the test uses a real one.
  it('a scheduled Antigravity refresh does not replace a manual catalog published during it', async () => {
    const scheduled = refreshProviderModels('antigravity', null, loadRegistry(), true);
    const scheduledFetch = await fetchStarted(1);
    const manual = refreshProviderModels('antigravity', null, loadRegistry());
    const manualFetch = await fetchStarted(2);
    manualFetch.resolve([model('manual-model')]);
    const manualResult = await manual;
    scheduledFetch.resolve([model('scheduled-model')]);
    const scheduledResult = await scheduled;

    expect(savedModelIds()).toEqual(['manual-model']);
    expect(manualResult.ok).toBe(true);
    expect(scheduledResult).toMatchObject({ skipped: true, modelSource: 'cache' });
  });

  // Principle: Mocks are for unmanaged dependencies only, so in-memory and managed dependencies need no abstraction for testing.
  it('a manual Antigravity refresh keeps the final word when a scheduled refresh publishes first', async () => {
    const manual = refreshProviderModels('antigravity', null, loadRegistry());
    const manualFetch = await fetchStarted(1);
    const scheduled = refreshProviderModels('antigravity', null, loadRegistry(), true);
    const scheduledFetch = await fetchStarted(2);
    scheduledFetch.resolve([model('scheduled-model')]);
    await scheduled;
    manualFetch.resolve([model('manual-model')]);
    await manual;

    expect(savedModelIds()).toEqual(['manual-model']);
  });

  // Principle: The best protection includes them in the test scope, so the test checks the assumptions the code makes about them.
  it('a scheduled Antigravity refresh writes no discovery generation', async () => {
    const scheduled = refreshProviderModels('antigravity', null, loadRegistry(), true);
    (await fetchStarted(1)).resolve([model('scheduled-model')]);
    await scheduled;

    const provider = loadRegistry().providers[0];
    expect(provider.accounts?.[0].modelDiscoveryGeneration).toBeUndefined();
    expect(provider.modelsCache?.models.map(entry => entry.id)).toEqual(['scheduled-model']);
  });
});
