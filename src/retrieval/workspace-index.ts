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
let workers = 0;

class LocalIndex implements WorkspaceIndex {
  constructor(private readonly options: WorkspaceIndexOptions) {}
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
  private timer?: NodeJS.Timeout;
  private work: Promise<void> = Promise.resolve();
  private draining = false;
  private querying = false;
  private admission?: Awaited<ReturnType<typeof openAdmission>>;
  private fts?: Awaited<ReturnType<typeof openIndexFts>>;
  private store: IndexStore | null = null;
  private active = false;
  private retiring = false;
  private restartRequested = false;
  state() { return this.phase; }
  private permitted(path: string) {
    try { return indexPath(path) && this.options.readPermission(path) === 'allow'; }
    catch { return false; }
  }
  start() {
    if (this.retiring) { this.restartRequested = true; return; }
    if (!['not-started', 'evicted', 'limited'].includes(this.phase)) return;
    if (workers >= MAX_WORKERS) { this.phase = 'limited'; return; }
    workers++;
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
    this.admission = await openAdmission(this.options.root);
    this.fts = await openIndexFts();
    const {root, keyringOperation, maxSnapshotBytes: maxBytes} = this.options;
    this.store = await openIndexStore({root, keyringOperation, maxBytes}).catch(() => null);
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
    this.arm();
  }
  private async refresh(path: string, saved?: IndexFileRecord, listed = false) {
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
  private arm() {
    clearTimeout(this.timer);
    if (this.phase !== 'ready') return;
    this.timer = setTimeout(() => {
      if (this.querying || this.draining) { this.arm(); return; }
      this.phase = 'evicted';
      this.retiring = true;
      this.work = this.work.then(() => this.save()).finally(() => this.release())
        .finally(() => {
          this.retiring = false;
          if (this.restartRequested && this.phase === 'evicted') this.start();
          this.restartRequested = false;
        });
    }, this.options.idleMs ?? 300_000).unref();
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
    if (this.active) { workers--; this.active = false; }
    await fts?.close();
  }
  private enqueue(path: string) {
    if (this.pending.size < 256) this.pending.add(path);
    else this.coverage.skipped++;
    this.schedule();
  }
  private schedule() {
    if (this.phase !== 'ready' || this.draining || this.querying || !this.pending.size) return;
    this.draining = true;
    this.work = this.work.then(async () => {
      try {
        while (this.phase === 'ready' && this.pending.size) {
          const path = this.pending.values().next().value!;
          this.pending.delete(path);
          await this.refresh(path);
        }
        this.debounceSave();
      } catch { await this.unavailable(); } finally { this.draining = false; this.schedule(); this.arm(); }
    });
  }
  observe({kind, path}: {kind: 'read' | 'write'; path: string}) {
    if (kind !== 'read' && kind !== 'write') return;
    if (this.phase === 'not-started' || this.phase === 'closed' || !this.permitted(path)) return;
    if (!this.observed.has(path) && this.observed.size >= 4096) { this.coverage.skipped++; return; }
    this.observed.add(path);
    if (this.phase === 'evicted' || (this.phase === 'limited' && workers < MAX_WORKERS)) this.start();
    this.enqueue(path);
  }
  async flush() {
    let work;
    do { work = this.work; await work; } while (work !== this.work);
    if (this.dirty) { this.work = this.work.then(() => this.save()); await this.work; }
    this.arm();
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
    if (this.phase === 'evicted' || (this.phase === 'limited' && workers < MAX_WORKERS)) this.start();
    if (this.phase !== 'ready' || this.querying || this.draining) return { status: 'cold', hits: [] };
    this.querying = true;
    const hits: IndexHit[] = [];
    const verified = new Map<string, {sha256: string; lines: string[]} | null>();
    try {
      for (const span of await this.fts!.search(query)) {
        const {path, startLine, endLine} = span;
        if (this.phase !== 'ready') break;
        if (!this.permitted(path) || readAllowed?.(path) === false) continue;
        if (!verified.has(path)) verified.set(path, await this.verify(path));
        const file = verified.get(path);
        if (!file || !this.permitted(path)) continue;
        if (hits.some(hit => hit.path === path && hit.startLine === startLine)) continue;
        hits.push({...span, sha256: file.sha256, text: file.lines.slice(startLine - 1, endLine).join('\n')});
        if (hits.length === PACKET_LOCATIONS) break;
      }
      return {status: 'warm', hits: this.phase === 'ready' ? hits.filter(hit => this.permitted(hit.path)) : []};
    } catch { return { status: 'cold', hits: [] }; }
    finally { this.querying = false; this.schedule(); this.arm(); }
  }
  async close() {
    if (this.phase !== 'closed') {
      this.phase = 'closed';
      clearTimeout(this.timer);
      this.pending.clear();
      this.observed.clear();
      this.work = this.work.then(() => this.save()).finally(() => this.release());
    }
    await this.work;
  }
}

export async function createWorkspaceIndex(options: WorkspaceIndexOptions): Promise<WorkspaceIndex> {
  return createSharedIndex(options, shared => new LocalIndex(shared));
}
