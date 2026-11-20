import { createDecipheriv, createHmac } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync, unlinkSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { readOrCreateWorkspaceDigestKey, type WorkspaceDigestKeyringOperation } from '../context/workspace-digest-key.js';
import { ensurePrivateDirectory, readFileBytesStrict } from '../durable-io.js';
import { getAppHome } from '../paths.js';
import { withRegistryWriteLock } from '../registry/lock.js';

export interface IndexChunk { startLine: number; endLine: number; terms: string[] }
export interface IndexFileRecord { path: string; sha256: string; chunks: IndexChunk[] }
export type IndexSnapshotLoad = { status: 'loaded'; records: IndexFileRecord[] } | { status: 'missing' | 'expired' | 'discarded' };
export interface IndexStore {
  readonly snapshotPath: string;
  load(): Promise<IndexSnapshotLoad>;
  save(records: readonly IndexFileRecord[]): Promise<void>;
}
export class IndexStoreQuotaError extends Error {}

export const workspaceLimit = 32 * 1024 * 1024;
const totalLimit = 8 * workspaceLimit;
const expiry = 30 * 86_400_000;
const format = 'retrieval-snapshot:v2';

function unseal(key: Buffer, aad: Buffer, bytes: Buffer): { savedAt: number; records: IndexFileRecord[] } {
  if (bytes.length < 28) throw new Error('invalid snapshot encoding');
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(aad);
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8'));
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function remainingQuota(home: string, id: string, savedAt: number): number {
  let size = 0;
  for (const entry of readdirSync(home, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === id || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
    try {
      const path = join(home, entry.name, 'snapshot');
      const stats = lstatSync(path);
      if (stats.isFile() && savedAt - stats.mtimeMs >= expiry) unlinkSync(path);
      else size += stats.size;
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return totalLimit - size;
}

function saveInWorker(data: {
  records: readonly IndexFileRecord[]; savedAt: number; limit: number; key: Buffer; aad: Buffer; snapshotPath: string;
}): Promise<void> {
  const script = import.meta.url.endsWith('.ts') ? './snapshot-worker.mjs' : './snapshot-worker.js';
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(script, import.meta.url), { workerData: data, execArgv: [] });
    worker.once('error', reject);
    worker.once('message', () => reject(new IndexStoreQuotaError('retrieval snapshot quota exceeded')));
    worker.once('exit', code => code === 0 ? resolve() : reject(new Error('Retrieval snapshot worker failed')));
  });
}

export async function openIndexStore(options: {
  root: string; keyringOperation?: WorkspaceDigestKeyringOperation; maxBytes?: number; now?: () => number;
}): Promise<IndexStore | null> {
  const cap = options.maxBytes ?? workspaceLimit;
  if (!Number.isSafeInteger(cap) || cap < 0) throw new Error('invalid retrieval quota');
  const secret = await readOrCreateWorkspaceDigestKey(options).catch(() => null);
  if (!secret) return null;
  const derive = (label: string) => createHmac('sha256', secret).update(format + '\0' + label).digest();
  const id = derive('root:' + realpathSync(options.root)).toString('hex');
  const key = derive('key:' + id);
  const aad = Buffer.from(format + ':' + id);
  const now = options.now ?? Date.now;
  const home = join(getAppHome(), 'retrieval');
  const directory = join(home, id);
  const snapshotPath = join(directory, 'snapshot');
  const locked = <T>(operation: () => T | Promise<T>) => {
    ensurePrivateDirectory(home);
    return withRegistryWriteLock(() => {
      ensurePrivateDirectory(directory);
      return operation();
    }, { lockPath: join(home, '.lock') });
  };
  return {
    snapshotPath,
    load: () => locked((): IndexSnapshotLoad => {
      try {
        const payload = readFileBytesStrict(snapshotPath, { requirePrivateMode: true, maxBytes: cap });
        const { savedAt, records } = unseal(key, aad, payload);
        const age = now() - savedAt;
        if (!Number.isSafeInteger(savedAt) || age < 0 || !Array.isArray(records)) throw new Error('invalid snapshot');
        if (age < expiry) return { status: 'loaded', records };
      } catch (error) {
        if (missing(error)) return { status: 'missing' };
        unlinkSync(snapshotPath);
        return { status: 'discarded' };
      }
      unlinkSync(snapshotPath);
      return { status: 'expired' };
    }),
    save: records => locked(() => {
      const savedAt = now();
      const limit = Math.min(cap, remainingQuota(home, id, savedAt));
      return saveInWorker({ records, savedAt, limit, key, aad, snapshotPath });
    }),
  };
}
