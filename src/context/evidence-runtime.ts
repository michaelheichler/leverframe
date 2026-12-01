import { createHash, createHmac } from 'node:crypto';
import { join, resolve } from 'node:path';
import { getAppHome } from '../paths.js';
import { createEvidenceStore, type EvidenceStore } from './evidence-store.js';
import { readOrCreateWorkspaceDigestKey } from './workspace-digest-key.js';

const stores = new Map<string, Promise<EvidenceStore>>();

export async function openEvidenceStore(): Promise<EvidenceStore> {
  const rawCap = process.env.LEVERFRAME_EVIDENCE_MAX_BYTES;
  const maxBytes = rawCap === undefined ? undefined : Number(rawCap);
  if (rawCap !== undefined && (!/^\d+$/.test(rawCap) || !Number.isSafeInteger(maxBytes) || maxBytes! <= 0)) throw new Error('invalid evidence cap');
  const home = resolve(getAppHome());
  const identity = JSON.stringify([home, maxBytes]);
  const existing = stores.get(identity);
  if (existing) return existing;
  if (stores.size >= 8) stores.delete(stores.keys().next().value!);
  const loading = readOrCreateWorkspaceDigestKey().then(secret => {
    const key = createHmac('sha256', Buffer.from(secret.slice(3), 'hex')).update('leverframe:evidence:v1').digest();
    const workspaceId = createHash('sha256').update(home).digest('hex');
    return createEvidenceStore({ directory: join(home, 'evidence'), key, workspaceId, maxBytes });
  }).catch(error => {
    if (stores.get(identity) === loading) stores.delete(identity);
    throw error;
  });
  stores.set(identity, loading);
  return loading;
}
