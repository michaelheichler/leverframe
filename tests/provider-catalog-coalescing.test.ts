import { expect, it, vi } from 'vitest';
import type { RefreshModelsResult } from '../src/registry/refresh-models.js';
import { fetchFreshProviderCatalog, refreshScheduledProviderCatalog } from '../src/provider-catalog.js';

const refreshAllProviderModels = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<RefreshModelsResult>>());

vi.mock('../src/registry/refresh-models.js', () => ({ refreshAllProviderModels }));
vi.mock('../src/registry/load.js', () => ({ loadRegistryProviders: async () => [] }));

// Principle: That makes it an unmanaged dependency, so the test mocks it and checks the calls.
it('scheduled catalog refresh waits for a foreground refresh in flight', async () => {
  const events: string[] = [];
  let finishForeground!: (result: RefreshModelsResult) => void;
  const foreground = new Promise<RefreshModelsResult>(resolve => { finishForeground = resolve; });
  refreshAllProviderModels.mockImplementation(() => {
    events.push('refresh');
    return events.length === 1 ? foreground : Promise.resolve({ refreshed: [] });
  });
  const providerIds = new Set(['p']);
  const browsing = fetchFreshProviderCatalog();
  const scheduled = refreshScheduledProviderCatalog(providerIds, 60_000);
  await new Promise(resolve => setTimeout(resolve, 0));
  events.push('foreground-finished');
  finishForeground({ refreshed: [] });

  await Promise.all([browsing, scheduled]);

  expect(events).toEqual(['refresh', 'foreground-finished', 'refresh']);
  expect(refreshAllProviderModels.mock.calls).toEqual([
    [expect.any(Function)],
    [expect.any(Function), { providerIds, maxAgeMs: 60_000 }],
  ]);
});
