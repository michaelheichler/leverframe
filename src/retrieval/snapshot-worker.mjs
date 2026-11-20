import { createCipheriv, randomBytes } from 'node:crypto';
import { lutimesSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { durableAtomicWrite } from '../durable-io.ts';

const { records, savedAt, limit, key, aad, snapshotPath } = workerData;
const plaintext = JSON.stringify({ savedAt, records });
if (Buffer.byteLength(plaintext) + 28 > limit) {
  parentPort.postMessage('quota');
} else {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const body = cipher.update(plaintext, 'utf8');
  const tail = cipher.final();
  durableAtomicWrite(snapshotPath, Buffer.concat([iv, cipher.getAuthTag(), body, tail]));
  const timestamp = new Date(savedAt);
  lutimesSync(snapshotPath, timestamp, timestamp);
}
