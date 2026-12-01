import { readFileStrict, durableAtomicWrite } from '../durable-io.js';
import { getAppHome } from '../paths.js';
import { join } from 'node:path';
import { AntigravityError, objectRecord } from './types.js';

const MANIFEST_URL = 'https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml';
const CACHE_LIFETIME_MS = 3 * 60 * 60 * 1000;
const pending = new Map<string, Promise<string>>();

function validVersion(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value);
}

function cachedVersion(path: string): string | undefined {
  try {
    const value = objectRecord(JSON.parse(readFileStrict(path, { requirePrivateMode: true, maxBytes: 4096 })));
    const age = Date.now() - Number(value?.fetchedAt);
    return validVersion(value?.version) && age >= 0 && age < CACHE_LIFETIME_MS ? value.version : undefined;
  } catch { return undefined; }
}

async function manifestVersion(options: { fetchImpl?: typeof fetch; signal?: AbortSignal }): Promise<string> {
  const signal = AbortSignal.timeout(5000);
  const response = await (options.fetchImpl ?? globalThis.fetch)(MANIFEST_URL, {
    signal, redirect: 'error', headers: { 'user-agent': 'electron-builder' },
  });
  if (!response.ok || !response.body) throw new AntigravityError('Antigravity client manifest is unavailable.', 503);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384) throw new AntigravityError('Antigravity client manifest exceeds the size limit.', 502);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const version = /^version:\s*['"]?(\d{1,6}\.\d{1,6}\.\d{1,6})['"]?\s*$/m.exec(Buffer.concat(chunks).toString('utf8'))?.[1];
  if (!validVersion(version)) throw new AntigravityError('Antigravity client manifest contains no valid version.', 502);
  return version;
}

async function clientVersion(options: { fetchImpl?: typeof fetch; signal?: AbortSignal }): Promise<string> {
  const override = process.env.LEVERFRAME_ANTIGRAVITY_VERSION;
  if (override !== undefined) {
    if (!validVersion(override)) throw new AntigravityError('Antigravity client version is invalid.', 400);
    return override;
  }
  options.signal?.throwIfAborted();
  const path = join(getAppHome(), 'antigravity', 'client-version.json');
  const cached = cachedVersion(path);
  if (cached) return cached;
  const existing = pending.get(path);
  if (existing) return existing;
  const loading = manifestVersion(options).then(version => {
    durableAtomicWrite(path, `${JSON.stringify({ version, fetchedAt: Date.now() })}\n`);
    return version;
  }).finally(() => pending.delete(path));
  pending.set(path, loading);
  return loading;
}

async function callerVersion(options: { fetchImpl?: typeof fetch; signal?: AbortSignal }): Promise<string> {
  const { signal } = options;
  signal?.throwIfAborted();
  if (!signal) return clientVersion(options);
  let rejectAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => { rejectAbort = () => reject(signal.reason); });
  signal.addEventListener('abort', rejectAbort, { once: true });
  try { return await Promise.race([clientVersion({ fetchImpl: options.fetchImpl }), aborted]); }
  finally { signal.removeEventListener('abort', rejectAbort); }
}

export async function antigravityUserAgent(options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}): Promise<string> {
  return `antigravity/hub/${await callerVersion(options)} (aidev_client; os_type=${process.platform}; arch=${process.arch})`;
}
