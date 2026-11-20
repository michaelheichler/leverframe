import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { lutimesSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { durableAtomicWrite, readFileBytesStrict } from '../durable-io.ts';

function unseal(key, aad, bytes) {
  if (bytes.length < 28) throw new Error('invalid snapshot encoding');
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(aad);
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8'));
}

function validRecord(record) {
  return typeof record?.path === 'string' && typeof record.sha256 === 'string' && /^[a-f0-9]{64}$/.test(record.sha256)
    && Array.isArray(record.chunks) && record.chunks.every(chunk =>
      Number.isSafeInteger(chunk?.startLine) && chunk.startLine >= 1
      && Number.isSafeInteger(chunk.endLine) && chunk.endLine >= chunk.startLine
      && Array.isArray(chunk.terms) && chunk.terms.every(term => typeof term === 'string'));
}

function load({key,aad,snapshotPath,limit,now,expiry}) {
  try {
    const bytes = readFileBytesStrict(snapshotPath,{requirePrivateMode:true,maxBytes:limit});
    const {savedAt,records} = unseal(key,aad,bytes);
    const age = now - savedAt;
    if (!Number.isSafeInteger(savedAt) || age < 0 || !Array.isArray(records)) return {status:'discarded'};
    if (age >= expiry) return {status:'expired'};
    return records.every(validRecord) ? {status:'loaded',records} : {status:'discarded'};
  } catch (error) { return {status:error.code === 'ENOENT' ? 'missing' : 'discarded'}; }
}
function save({records,savedAt,limit,key,aad,snapshotPath}) {
  const plaintext = JSON.stringify({ savedAt, records });
  if (Buffer.byteLength(plaintext) + 28 > limit) return 'quota';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const body = cipher.update(plaintext, 'utf8');
  const tail = cipher.final();
  durableAtomicWrite(snapshotPath, Buffer.concat([iv, cipher.getAuthTag(), body, tail]));
  const timestamp = new Date(savedAt);
  lutimesSync(snapshotPath, timestamp, timestamp);
}
function* recordBatches(records) {
  const limit = 256 * 1024;
  let batch = [];
  let bytes = 2;
  for (const {path, sha256, chunks} of records) {
    let part = { path, sha256, chunks: [] };
    const header = Buffer.byteLength(JSON.stringify(part)) + 1;
    if (header + 2 > limit) throw new Error('Oversized retrieval record header');
    if (batch.length && bytes + header > limit) { yield batch; batch = []; bytes = 2; }
    batch.push(part);
    bytes += header;
    for (const chunk of chunks) {
      const size = Buffer.byteLength(JSON.stringify(chunk)) + 1;
      if (bytes + size > limit) {
        part = { chunks: [] };
        const overhead = Buffer.byteLength(JSON.stringify([part]));
        if (overhead + size > limit) throw new Error('Oversized retrieval chunk');
        yield batch;
        batch = [part];
        bytes = overhead;
      }
      part.chunks.push(chunk);
      bytes += size;
    }
  }
  if (batch.length) yield batch;
}

async function sendSnapshot(result) {
  if (result.status === 'loaded') {
    const { records } = result;
    for (const batch of recordBatches(records)) {
      parentPort.postMessage(batch);
      await new Promise(resolve => parentPort.once('message', resolve));
    }
    parentPort.postMessage({ status: 'loaded' });
  } else {
    parentPort.postMessage(result);
  }
}

if (workerData.op === 'load') await sendSnapshot(load(workerData));
else parentPort.postMessage(save(workerData));
