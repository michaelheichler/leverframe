import { createHash } from 'node:crypto';
import type { KeyringOperation, KeyringResult } from '../keyring-operations.js';
import { createSharedIndex } from './shared-workspace-index.js';
import { indexPath, openAdmission } from './index-admission.js';
import { makeIndexRecord, openIndexFts } from './index-fts.js';
import { openIndexStore, workspaceLimit, type IndexFileRecord, type IndexStore } from './index-store.js';

export type ReadPermission = (path: string) => 'allow' | 'ask' | 'deny';
export interface WorkspaceIndexOptions {
  root: string;
  readPermission: ReadPermission;
  keyringOperation?: (operation: KeyringOperation) => Promise<KeyringResult>;
  idleMs?: number;
  maxSnapshotBytes?: number;
}
export interface IndexHit { path: string; startLine: number; endLine: number; sha256: string; text: string }
export interface IndexSearchResult { status: 'cold' | 'warm'; hits: IndexHit[] }
export interface IndexCoverage {
  eligible: number;
  indexed: number;
  reused: number;
  skipped: number;
  persisted: boolean;
}
export type WorkspaceIndexState =
  'not-started' | 'scanning' | 'ready' | 'evicted' | 'limited' | 'unavailable' | 'closed';
export interface WorkspaceIndex {
  start(): void;
  shortlist(query: string, readAllowed?: (path: string) => boolean): Promise<{status: 'cold' | 'warm'; hits: (IndexHit & {lexical:number})[]}>;
  search(query: string, readAllowed?: (path: string) => boolean): Promise<IndexSearchResult>;
  observe(operation: { kind: 'read' | 'write'; path: string }): void;
  flush(): Promise<IndexCoverage>;
  state(): WorkspaceIndexState;
  close(): Promise<void>;
}
const blank = (): IndexCoverage => ({ eligible: 0, indexed: 0, reused: 0, skipped: 0, persisted: false });
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const PACKET_LOCATIONS = 3;
const SNAPSHOT_ENVELOPE_BYTES = 28 + Buffer.byteLength(JSON.stringify({savedAt: Number.MAX_SAFE_INTEGER, records: []}));
const MAX_WORKERS = 4;
const workers = new Map<string, LocalIndex>();
function hasCapacity(root: string) { return workers.has(root) || workers.size < MAX_WORKERS; }

class LocalIndex implements WorkspaceIndex {
  constructor(private readonly options: WorkspaceIndexOptions, private readonly ready: () => void,
    private readonly evict: () => void, previous?: Promise<void>) {
    this.work = previous?.catch(() => {}) ?? Promise.resolve();
  }
  private phase: WorkspaceIndexState = 'not-started';
  private coverage = blank();
  private records = new Map<string, IndexFileRecord>();
  private sizes = new Map<string, number>();
  private size = 0;
  private oversized = new Set<string>();
  private eligible = new Set<string>();
  private saveTimer?: NodeJS.Timeout;
  private dirty = false;
  private observed = new Set<string>();
  private pending = new Set<string>();
  private deferred = new Set<string>();
  private work: Promise<void> = Promise.resolve();
  private draining = false;
  private readers = 0;
  private admission?: Awaited<ReturnType<typeof openAdmission>>;
  private fts?: Awaited<ReturnType<typeof openIndexFts>>;
  private store: IndexStore | null = null;
  private active = false;
  state() { return this.phase; }
  private permitted(path: string) {
    try { return indexPath(path) && this.options.readPermission(path) === 'allow'; }
    catch { return false; }
  }
  start() {
    if (!['not-started', 'evicted', 'limited'].includes(this.phase)) return;
    if (!hasCapacity(this.options.root)) { this.phase = 'limited'; return; }
    workers.set(this.options.root, this);
    this.active = true;
    this.phase = 'scanning';
    this.coverage = blank();
    this.work = this.work.then(() => this.scan()).catch(() => this.unavailable());
  }
  private async unavailable() {
    if (this.phase !== 'closed') this.phase = 'unavailable';
    await this.release();
  }
  private async scan() {
    if (this.phase !== 'scanning') return;
    this.admission = await openAdmission(this.options.root);
    this.fts = await openIndexFts(this.options.root, this.evict);
    const options = this.options;
    const {root, keyringOperation} = options;
    this.store = await openIndexStore({root, keyringOperation, get maxBytes() { return options.maxSnapshotBytes; }}).catch(() => null);
    const snapshot = await this.store?.load().catch(() => null);
    const saved = new Map(snapshot?.status === 'loaded' ? snapshot.records.map(row => [row.path, row]) : []);
    const files = await this.admission.inventory();
    for (const path of files) {
      if (this.phase !== 'scanning') return;
      await this.refresh(path, saved.get(path), true);
    }
    for (const path of this.observed) {
      if (this.phase !== 'scanning') return;
      this.pending.delete(path);
      await this.refresh(path, saved.get(path));
    }
    if (this.phase !== 'scanning') return;
    this.dirty = true;
    await this.save();
    if (this.phase !== 'scanning') return;
    this.phase = 'ready';
    this.schedule();
    this.ready();
  }
  private async refresh(path: string, saved?: IndexFileRecord, listed = false) {
    if (!this.permitted(path)) this.deferred.add(path);
    else this.deferred.delete(path);
    const admitted = this.permitted(path) && (listed ||
      await this.admission!.current(path, this.observed.has(path)).catch(() => false));
    const bytes = admitted && this.permitted(path) ? await this.admission!.read(path) : null;
    if (admitted) this.eligible.add(path);
    else this.eligible.delete(path);
    this.coverage.eligible = this.eligible.size;
    this.oversized.delete(path);
    if (bytes && this.permitted(path)) {
      const hash = digest(bytes);
      const reused = saved?.sha256 === hash;
      const record = reused ? saved : makeIndexRecord(path, hash, bytes.toString());
      const size = Buffer.byteLength(JSON.stringify(record)) + 1;
      const total = this.size - (this.sizes.get(path) ?? 0) + size;
      if (total + SNAPSHOT_ENVELOPE_BYTES <= (this.options.maxSnapshotBytes ?? workspaceLimit)) {
        await this.fts!.replace(record);
        this.records.set(path, record);
        this.sizes.set(path, size);
        this.size = total;
        this.coverage[reused ? 'reused' : 'indexed']++;
        return;
      }
      this.oversized.add(path);
    }
    this.coverage.skipped++;
    if (this.records.delete(path)) {
      this.size -= this.sizes.get(path)!;
      this.sizes.delete(path);
      await this.fts!.remove(path);
    }
  }
  private async save() {
    clearTimeout(this.saveTimer);
    if (!this.dirty) return;
    this.dirty = false;
    this.coverage.persisted = false;
    if (!this.store) return;
    try {
      await this.store.save([...this.records.values()]);
      this.coverage.persisted = true;
    } catch { /* Retrieval stays available from RAM. */ }
  }
  private debounceSave() {
    this.dirty = true;
    this.coverage.persisted = false;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.work = this.work.then(() => this.save());
    }, 250).unref();
  }
  expand(retryOversized: boolean) {
    this.work = this.work.then(async () => {
      if (this.phase !== 'ready') return;
      let changed = false;
      const keep = this.quotaView(this.options.maxSnapshotBytes ?? workspaceLimit, path => this.permitted(path));
      if (keep) for (const path of this.records.keys()) {
        if (keep.has(path)) continue;
        this.records.delete(path);
        this.size -= this.sizes.get(path)!;
        this.sizes.delete(path);
        this.oversized.add(path);
        await this.fts!.remove(path);
        changed = true;
      }
      for (const path of new Set([...this.deferred, ...(retryOversized ? this.oversized : [])])) {
        if (this.phase !== 'ready') break;
        if (!this.permitted(path)) continue;
        await this.refresh(path);
        changed = true;
      }
      if (changed) this.debounceSave();
    }).catch(() => this.unavailable());
  }
  quotaView(limit: number, allowed: (path: string) => boolean) {
    if (limit >= this.size + SNAPSHOT_ENVELOPE_BYTES) return undefined;
    const paths = new Set<string>();
    let total = SNAPSHOT_ENVELOPE_BYTES;
    for (const [path, bytes] of this.sizes) {
      if (total + bytes > limit || !allowed(path)) continue;
      paths.add(path);
      total += bytes;
    }
    return paths;
  }
  private async release() {
    const fts = this.fts;
    this.fts = undefined;
    this.store = null;
    clearTimeout(this.saveTimer);
    this.eligible.clear();
    this.oversized.clear();
    this.records.clear();
    this.sizes.clear();
    this.size = 0;
    if (this.active) {
      if (workers.get(this.options.root) === this) workers.delete(this.options.root);
      this.active = false;
    }
    await fts?.close();
  }
  private enqueue(path: string) {
    if (this.pending.size < 256) this.pending.add(path);
    else this.coverage.skipped++;
    this.schedule();
  }
  private schedule() {
    if (this.phase !== 'ready' || this.draining || this.readers || !this.pending.size) return;
    this.draining = true;
    this.work = this.work.then(async () => {
      try {
        while (this.phase === 'ready' && this.pending.size) {
          const path = this.pending.values().next().value!;
          this.pending.delete(path);
          await this.refresh(path);
        }
        this.debounceSave();
      } catch { await this.unavailable(); } finally { this.draining = false; this.schedule(); }
    });
  }
  observe({kind, path}: {kind: 'read' | 'write'; path: string}) {
    if (kind !== 'read' && kind !== 'write') return;
    if (this.phase === 'not-started' || this.phase === 'closed' || !this.permitted(path)) return;
    if (!this.observed.has(path) && this.observed.size >= 4096) { this.coverage.skipped++; return; }
    this.observed.add(path);
    if (this.phase === 'evicted' || (this.phase === 'limited' && hasCapacity(this.options.root))) this.start();
    this.enqueue(path);
  }
  async flush() {
    let work;
    do { work = this.work; await work; } while (work !== this.work);
    if (this.dirty) { this.work = this.work.then(() => this.save()); await this.work; }
    return { ...this.coverage };
  }
  private async verify(path: string) {
    const bytes = this.eligible.has(path) ? await this.admission!.read(path) : null;
    const sha256 = bytes && digest(bytes);
    if (bytes && sha256 && sha256 === this.records.get(path)?.sha256) {
      return {sha256, lines: bytes.toString().replace(/\r?\n$/, '').split(/\r?\n/)};
    }
    this.enqueue(path);
    return null;
  }
  async search(query: string, readAllowed?: (path: string) => boolean): Promise<IndexSearchResult> {
    const result = await this.verifiedHits(query,PACKET_LOCATIONS,readAllowed);
    return {status:result.status,hits:result.hits.map(({lexical:_score,...hit}) => hit)};
  }
  shortlist(query: string, readAllowed?: (path: string) => boolean) { return this.verifiedHits(query, 12, readAllowed); }
  private async verifiedHits(query: string, limit: number, readAllowed?: (path: string) => boolean): ReturnType<WorkspaceIndex['shortlist']> {
    if (this.phase === 'evicted' || (this.phase === 'limited' && hasCapacity(this.options.root))) this.start();
    if (this.phase !== 'ready' || this.draining || this.readers >= 8) return { status: 'cold', hits: [] };
    this.readers++;
    const hits: (IndexHit & {lexical:number})[] = [];
    const verified = new Set<string>();
    try {
      for (const span of await this.fts!.search(query)) {
        const {path, startLine, endLine} = span;
        if (this.phase !== 'ready') break;
        if (!this.permitted(path) || readAllowed?.(path) === false) continue;
        if (verified.has(path)) continue;
        verified.add(path);
        const file = await this.verify(path);
        if (!file || !this.permitted(path)) continue;
        hits.push({...span, sha256: file.sha256, text: file.lines.slice(startLine - 1, endLine).join('\n')});
        if (hits.length === limit) break;
      }
      return {status: 'warm', hits: this.phase === 'ready' ? hits.filter(hit => this.permitted(hit.path) && readAllowed?.(hit.path) !== false) : []};
    } catch { return { status: 'cold', hits: [] }; }
    finally { this.readers--; this.schedule(); }
  }
  async close() {
    if (this.phase !== 'closed') {
      this.phase = 'closed';
      this.deferred.clear();
      this.pending.clear();
      this.observed.clear();
      this.work = this.work.then(() => this.save()).finally(() => this.release());
    }
    await this.work;
  }
}

export async function createWorkspaceIndex(options: WorkspaceIndexOptions): Promise<WorkspaceIndex> {
  return createSharedIndex(options, (shared, ready, evict, previous) => new LocalIndex(shared, ready, evict, previous));
}
