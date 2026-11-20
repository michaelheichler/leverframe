import { createHmac } from 'node:crypto';
import { lstatSync, readdirSync, rmdirSync, realpathSync, unlinkSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { readOrCreateWorkspaceDigestKey, type WorkspaceDigestKeyringOperation } from '../context/workspace-digest-key.js';
import { ensurePrivateDirectory } from '../durable-io.js';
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

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function removeEmpty(directory: string) {
  try { rmdirSync(directory); } catch (error) {
    if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
  }
}

function remainingQuota(home: string, id: string, savedAt: number): number {
  let size = 0;
  for (const entry of readdirSync(home, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === id || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
    try {
      const path = join(home, entry.name, 'snapshot');
      const stats = lstatSync(path);
      if (stats.isFile() && savedAt - stats.mtimeMs >= expiry) { unlinkSync(path); removeEmpty(join(home,entry.name)); }
      else size += stats.size;
    } catch (error) {
      if (!missing(error)) throw error;
      removeEmpty(join(home,entry.name));
    }
  }
  return totalLimit - size;
}

function snapshotWorker<T>(data: Record<string,unknown>): Promise<T> {
  const script = import.meta.url.endsWith('.ts') ? './snapshot-worker.mjs' : './snapshot-worker.js';
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(script, import.meta.url), { workerData: data, execArgv: [] });
    worker.once('error', reject);
    const records: IndexFileRecord[] = [];
    worker.on('message', result => {
      if (Array.isArray(result)) {
        for (const part of result) {
          if ('path' in part) records.push(part);
          else records[records.length - 1].chunks.push(...part.chunks);
        }
        worker.postMessage(null);
      } else if (result === 'quota') {
        reject(new IndexStoreQuotaError('retrieval snapshot quota exceeded'));
      } else {
        resolve(result?.status === 'loaded' ? { ...result, records } : result);
      }
    });
    worker.once('exit', () => reject(new Error('Retrieval snapshot worker failed')));
  });
}

export async function openIndexStore(options: {
  root: string; keyringOperation?: WorkspaceDigestKeyringOperation; maxBytes?: number; now?: () => number;
}): Promise<IndexStore | null> {
  const cap = () => {
    const bytes = options.maxBytes ?? workspaceLimit;
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('invalid retrieval quota');
    return bytes;
  };
  cap();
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
    load: () => locked(async () => {
      const result = await snapshotWorker<IndexSnapshotLoad>({op:'load',key,aad,snapshotPath,limit:cap(),now:now(),expiry});
      if (result.status === 'expired' || result.status === 'discarded') unlinkSync(snapshotPath);
      if (result.status !== 'loaded') removeEmpty(directory);
      return result;
    }),
    save: records => locked(() => {
      const savedAt = now();
      const limit = Math.min(cap(), remainingQuota(home, id, savedAt));
      return snapshotWorker<void>({ records, savedAt, limit, key, aad, snapshotPath });
    }),
  };
}
