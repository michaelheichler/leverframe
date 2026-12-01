import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { runIsolatedKeyringOperation, type KeyringOperation } from '../src/credential-store.js';

type KeyringState = Record<string, Record<string, string>>;
const roots = new Set<string>();
const account = 'provider:fixture';
const generation = '12345678-1234-4123-8123-123456789abc';
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.clear();
});

const nativeSource = `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const { statePath, logPath, ignoreWrites } = globalThis.fixturePaths;
const load = () => JSON.parse(readFileSync(statePath, 'utf8'));
const save = state => writeFileSync(statePath, JSON.stringify(state));
export class Entry {
  constructor(service, account) { this.service = service; this.account = account; }
  getPassword() { appendFileSync(logPath, JSON.stringify([this.service, this.account]) + '\\n'); return load()[this.service]?.[this.account] ?? null; }
  setPassword(value) { const state = load(); if (ignoreWrites && this.service === 'leverframe') return true; (state[this.service] ??= {})[this.account] = value; save(state); return true; }
  deletePassword() { const state = load(); const had = Object.hasOwn(state[this.service] ?? {}, this.account); if (state[this.service]) delete state[this.service][this.account]; save(state); return had; }
}
export const findCredentials = service => Object.entries(load()[service] ?? {}).map(([account, password]) => ({ account, password }));
`;

function recordingKeyring(initial: KeyringState, ignoreWrites = false) {
  const root = mkdtempSync(join(process.env['HOME']!, 'keyring-read-dedup-'));
  roots.add(root);
  const statePath = join(root, 'state.json');
  const logPath = join(root, 'reads.jsonl');
  const modulePath = join(root, 'native.mjs');
  writeFileSync(statePath, JSON.stringify(initial));
  writeFileSync(logPath, '');
  writeFileSync(modulePath, `globalThis.fixturePaths = ${JSON.stringify({ statePath, logPath, ignoreWrites })};\n` + nativeSource);
  return {
    run: (operation: KeyringOperation) => runIsolatedKeyringOperation(operation, {
      moduleUrl: pathToFileURL(modulePath).href, skipAvailabilityCheck: true, timeoutMs: 5000,
    }),
    reads: () => readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line) as string[]),
    state: () => JSON.parse(readFileSync(statePath, 'utf8')) as KeyringState,
    replace: (value: KeyringState) => writeFileSync(statePath, JSON.stringify(value)),
  };
}

function shortState(value: string): KeyringState {
  return {
    leverframe: { [account]: value },
    'leverframe-journal': { [account]: JSON.stringify({ schemaVersion: 1, mode: 'active', active: { kind: 'short', digest: digest(value) }, retired: [] }) },
  };
}

function chunkState(value: string): KeyringState {
  const marker = { version: 3, generation, count: 2, digest: digest(value) };
  return {
    leverframe: { [account]: `__relay_chunked__:v3:${generation}:2:${digest(value)}` },
    'leverframe-journal': { [account]: JSON.stringify({ schemaVersion: 1, mode: 'active', active: { kind: 'chunks', marker }, retired: [] }) },
    'leverframe-chunks': { [`${account}::chunk::${generation}::0`]: value.slice(0, 1200), [`${account}::chunk::${generation}::1`]: value.slice(1200) },
  };
}

// Principle: Mock only at the edge.
it('reads each native key once while resolving an active short credential', async () => {
  const keyring = recordingKeyring(shortState('fixture-credential'));

  const result = await keyring.run({ operation: 'read', service: 'leverframe', account });

  expect(result).toEqual({ ok: true, value: 'fixture-credential' });
  expect(keyring.reads().sort()).toEqual([
    ['leverframe', account], ['leverframe-deleted', account], ['leverframe-journal', account],
  ].sort());
});

// Principle: Mock only at the edge.
it('reads each chunk once while reconciling and returning an active chunked credential', async () => {
  const value = 'fixture-chunk-content-'.repeat(100);
  const keyring = recordingKeyring(chunkState(value));

  const result = await keyring.run({ operation: 'read', service: 'leverframe', account });

  expect(result).toEqual({ ok: true, value });
  expect(keyring.reads().sort()).toEqual([
    ['leverframe', account], ['leverframe-deleted', account], ['leverframe-journal', account],
    ['leverframe-chunks', `${account}::chunk::${generation}::0`], ['leverframe-chunks', `${account}::chunk::${generation}::1`],
  ].sort());
});

// Principle: Mock only at the edge.
it('reads a changed native credential again in the next helper operation', async () => {
  const keyring = recordingKeyring(shortState('first-fixture-value'));

  const first = await keyring.run({ operation: 'read', service: 'leverframe', account });
  keyring.replace(shortState('second-fixture-value'));
  const second = await keyring.run({ operation: 'read', service: 'leverframe', account });

  expect(first).toEqual({ ok: true, value: 'first-fixture-value' });
  expect(second).toEqual({ ok: true, value: 'second-fixture-value' });
  expect(keyring.reads().filter(([service]) => service === 'leverframe')).toEqual([['leverframe', account], ['leverframe', account]]);
});

// Principle: Mock only at the edge.
it('verifies a replacement against the native value after invalidating the read cache', async () => {
  const keyring = recordingKeyring(shortState('first-fixture-value'));

  const result = await keyring.run({ operation: 'write', service: 'leverframe', account, value: 'replacement-fixture-value' });

  expect(result).toMatchObject({ ok: true });
  expect(keyring.state().leverframe?.[account]).toBe('replacement-fixture-value');
  expect(keyring.reads().filter(([service]) => service === 'leverframe').length).toBeGreaterThan(1);
});

// Principle: Mock only at the edge.
it('rejects a native replacement that claims success without storing the new value', async () => {
  const keyring = recordingKeyring(shortState('first-fixture-value'), true);

  const result = await keyring.run({ operation: 'write', service: 'leverframe', account, value: 'replacement-fixture-value' });

  expect(result).toMatchObject({ ok: false });
  expect(keyring.state().leverframe?.[account]).toBe('first-fixture-value');
});
