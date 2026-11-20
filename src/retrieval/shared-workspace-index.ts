import { realpathSync } from 'node:fs';
import type { WorkspaceIndex, WorkspaceIndexOptions } from './workspace-index.js';

type Factory = (options: WorkspaceIndexOptions) => WorkspaceIndex;
type Permit = (path: string) => boolean;
interface SharedWorker {
  index: WorkspaceIndex;
  permits: Set<Permit>;
}

const workers = new Map<string, SharedWorker>();

function acquire(root: string, options: WorkspaceIndexOptions, make: Factory, permit: Permit) {
  let worker = workers.get(root);
  if (!worker) {
    const permits = new Set<Permit>();
    const index = make({ ...options, root, readPermission(path) {
      for (const allows of permits) if (allows(path)) return 'allow';
      return 'deny';
    } });
    worker = { index, permits };
    workers.set(root, worker);
  }
  worker.permits.add(permit);
  return worker;
}

export async function createSharedIndex(options: WorkspaceIndexOptions, make: Factory): Promise<WorkspaceIndex> {
  let root: string;
  let worker: SharedWorker | undefined;
  let closed = false;
  let failed = false;
  let closing: Promise<void> | undefined;
  const permit: Permit = path => {
    try { return !closed && options.readPermission(path) === 'allow'; }
    catch { return false; }
  };
  return {
    start() {
      if (closed) return;
      try {
        if (!worker) {
          root = realpathSync(options.root);
          worker = acquire(root, options, make, permit);
        }
        worker.index.start();
        failed = false;
      } catch { failed = true; }
    },
    state() {
      if (closed) return 'closed';
      if (failed) return 'unavailable';
      return worker?.index.state() ?? 'not-started';
    },
    async search(query, readAllowed) {
      if (!worker || closed || failed) return { status: 'cold', hits: [] };
      const allowed = (path: string) => {
        try { return permit(path) && (!readAllowed || readAllowed(path)); }
        catch { return false; }
      };
      const result = await worker.index.search(query, allowed);
      return { status: result.status, hits: result.hits.filter(hit => allowed(hit.path)) };
    },
    observe(operation) {
      if (worker && !failed && permit(operation.path)) worker.index.observe(operation);
    },
    async flush() {
      if (worker && !closed && !failed) return worker.index.flush();
      return { eligible: 0, indexed: 0, reused: 0, skipped: 0, persisted: false };
    },
    async close() {
      closed = true;
      if (worker?.permits.delete(permit) && !worker.permits.size) {
        workers.delete(root);
        closing = worker.index.close();
      }
      worker = undefined;
      await closing;
    },
  };
}
