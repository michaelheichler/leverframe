import { realpathSync } from 'node:fs';
import { indexPath } from './index-admission.js';
import { workspaceLimit } from './index-store.js';
import type { WorkspaceIndex, WorkspaceIndexOptions, WorkspaceIndexState } from './workspace-index.js';

interface SharedCore extends WorkspaceIndex {
  expand(retryOversized: boolean): void;
  quotaView(limit: number, allowed: (path: string) => boolean): Set<string> | undefined;
}
type Factory = (options: WorkspaceIndexOptions, ready: () => void, evict: () => void, previous?: Promise<void>) => SharedCore;
type Lease = { allows(path: string): boolean; arm(): void; evict(): void; cap: number };
interface Entry { core: SharedCore; leases: Set<Lease>; root: string }
const roots = new Map<string, Entry>();
const retiring = new Map<string, Promise<void>>();
const cold = () => ({ status: 'cold' as const, hits: [] });

function acquire(options: WorkspaceIndexOptions, lease: Lease, make: Factory): Entry {
  const root = realpathSync(options.root);
  const existing = roots.get(root);
  if (existing) {
    let retryOversized = true;
    for (const member of existing.leases) if (member.cap >= lease.cap) retryOversized = false;
    existing.leases.add(lease);
    existing.core.expand(retryOversized);
    return existing;
  }
  const leases = new Set([lease]);
  let lastCap = lease.cap;
  const core = make({ ...options, root,
    readPermission(path) {
      for (const member of leases) if (member.allows(path)) return 'allow';
      return 'deny';
    },
    get maxSnapshotBytes() {
      let cap = 0;
      for (const member of leases) cap = Math.max(cap, member.cap);
      if (leases.size) lastCap = cap;
      return lastCap;
    },
  }, () => { for (const member of leases) member.arm(); }, () => { for (const member of leases) member.evict(); }, retiring.get(root));
  const entry = { root, core, leases };
  roots.set(root, entry);
  return entry;
}

export async function createSharedIndex(options: WorkspaceIndexOptions, make: Factory): Promise<WorkspaceIndex> {
  let entry: Entry | undefined;
  let inactive: WorkspaceIndexState = 'not-started';
  let timer: NodeJS.Timeout | undefined;
  let querying = false;
  const observed = new Set<string>();
  let retirement: Promise<void> | undefined;
  const lease: Lease = {
    cap: options.maxSnapshotBytes ?? workspaceLimit,
    allows(path) { try { return options.readPermission(path) === 'allow'; } catch { return false; } },
    evict() { inactive = 'evicted'; detach(); },
    arm() {
      clearTimeout(timer);
      if (entry?.core.state() !== 'ready' || querying) return;
      timer = setTimeout(() => { inactive = 'evicted'; detach(); }, options.idleMs ?? 300_000).unref();
    },
  };
  function detach() {
    clearTimeout(timer);
    if (!entry) return;
    const { root, core, leases } = entry;
    entry = undefined;
    leases.delete(lease);
    if (leases.size) {
      if ([...leases].every(member => member.cap < lease.cap)) core.expand(false);
      return;
    }
    roots.delete(root);
    const done = core.close().finally(() => { if (retiring.get(root) === done) retiring.delete(root); });
    retiring.set(root, done);
    retirement = done;
  }
  function start() {
    if (inactive === 'closed') return;
    try {
      const waking = !entry;
      entry ??= acquire(options, lease, make);
      entry.core.start();
      if (waking) for (const path of observed) {
        if (lease.allows(path)) entry.core.observe({ kind: 'read', path });
      }
      lease.arm();
    } catch { inactive = 'unavailable'; }
  }
  async function lookup<T extends {status: 'cold' | 'warm'; hits: unknown[]}>(
    run: (core: SharedCore, allowed: (path: string) => boolean) => Promise<T>, extra?: (path: string) => boolean,
  ) {
    if (!entry && inactive === 'evicted') start();
    if (!entry || querying) return cold();
    const current = entry;
    const quota = current.core.quotaView(lease.cap, lease.allows);
    const allowed = (path: string) => entry === current && lease.allows(path) && (!quota || quota.has(path)) && extra?.(path) !== false;
    querying = true;
    clearTimeout(timer);
    try { return await run(current.core, allowed); }
    finally { querying = false; lease.arm(); }
  }
  return {
    start,
    state: () => entry?.core.state() ?? inactive,
    shortlist: (query, extra) => lookup((core, allowed) => core.shortlist(query, allowed), extra),
    search: (query, extra) => lookup((core, allowed) => core.search(query, allowed), extra),
    observe(op) {
      if (op.kind !== 'read' && op.kind !== 'write') return;
      if ((!entry && inactive !== 'evicted') || !indexPath(op.path) || !lease.allows(op.path)) return;
      if (!entry && inactive === 'evicted') start();
      if (entry && observed.size < 4096) observed.add(op.path);
      entry?.core.observe(op);
      lease.arm();
    },
    async flush() {
      const result = await entry?.core.flush();
      lease.arm();
      return result ?? { eligible: 0, indexed: 0, reused: 0, skipped: 0, persisted: false };
    },
    async close() { inactive = 'closed'; observed.clear(); detach(); await retirement; },
  };
}
