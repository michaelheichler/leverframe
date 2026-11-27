import type { RefreshModelsResult } from '../registry/refresh-models.js';

export const PROXY_CATALOG_REFRESH_INTERVAL_MS = 30 * 60 * 1000;

export function scheduleCatalogRefresh(
  refresh: () => Promise<RefreshModelsResult>,
  report: (result: RefreshModelsResult | null) => void,
  intervalMs = PROXY_CATALOG_REFRESH_INTERVAL_MS,
): () => void {
  let closed = false;
  let timer: NodeJS.Timeout;

  const tick = async (): Promise<void> => {
    let result: RefreshModelsResult | null;
    try {
      result = await refresh();
    } catch {
      result = null;
    }
    if (closed) return;
    try {
      report(result);
    } finally {
      if (!closed) schedule();
    }
  };

  const schedule = () => {
    timer = setTimeout(() => {
      void tick().catch(() => {});
    }, intervalMs);
    timer.unref();
  };
  schedule();
  return () => {
    closed = true;
    clearTimeout(timer);
  };
}
