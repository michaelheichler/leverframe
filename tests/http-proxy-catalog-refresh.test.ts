import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scheduleCatalogRefresh } from '../src/http-proxy/catalog-refresh.js';
import type { RefreshModelsResult } from '../src/registry/refresh-models.js';

const POLL_INTERVAL_MS = 50;

function refreshedCatalog(): RefreshModelsResult {
  return { refreshed: [{ id: 'fixture-go', name: 'Fixture Go', ok: true, modelSource: 'live' }] };
}

function deferredCatalog(): { promise: Promise<RefreshModelsResult>; resolve: (result: RefreshModelsResult) => void } {
  let resolve!: (result: RefreshModelsResult) => void;
  const promise = new Promise<RefreshModelsResult>(complete => { resolve = complete; });
  return { promise, resolve };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// Principle: A test must verify what the code does for its client, never how it does it.
it('waits the refresh interval after startup before asking for new catalog metadata', async () => {
  const refresh = vi.fn(async () => refreshedCatalog());
  const report = vi.fn<(result: RefreshModelsResult | null) => void>();
  const close = scheduleCatalogRefresh(refresh, report, POLL_INTERVAL_MS);

  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1);

  expect(refresh).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
  close();
});

// Principle: A test must verify what the code does for its client, never how it does it.
it('coalesces polling while a slow catalog refresh is in progress', async () => {
  const pending = deferredCatalog();
  const refresh = vi.fn(() => pending.promise);
  const report = vi.fn<(result: RefreshModelsResult | null) => void>();
  const close = scheduleCatalogRefresh(refresh, report, POLL_INTERVAL_MS);
  const result = refreshedCatalog();

  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
  pending.resolve(result);
  await vi.advanceTimersByTimeAsync(0);

  expect(refresh.mock.calls).toEqual([[]]);
  expect(report.mock.calls).toEqual([[result]]);
  close();
});

// Principle: A test must verify what the code does for its client, never how it does it.
it('reports a failed refresh without stopping later polls', async () => {
  const result = refreshedCatalog();
  const refresh = vi.fn<() => Promise<RefreshModelsResult>>()
    .mockRejectedValueOnce(new Error('Fixture catalog unavailable'))
    .mockResolvedValue(result);
  const report = vi.fn<(result: RefreshModelsResult | null) => void>();
  const close = scheduleCatalogRefresh(refresh, report, POLL_INTERVAL_MS);

  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);

  expect(refresh.mock.calls).toEqual([[], []]);
  expect(report.mock.calls).toEqual([[null], [result]]);
  close();
});

// Principle: A test must verify what the code does for its client, never how it does it.
it('suppresses an outstanding refresh result and future refreshes when the proxy closes', async () => {
  const pending = deferredCatalog();
  const refresh = vi.fn(() => pending.promise);
  const report = vi.fn<(result: RefreshModelsResult | null) => void>();
  const close = scheduleCatalogRefresh(refresh, report, POLL_INTERVAL_MS);

  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
  close();
  pending.resolve(refreshedCatalog());
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);

  expect(refresh.mock.calls).toEqual([[]]);
  expect(report).not.toHaveBeenCalled();
});
