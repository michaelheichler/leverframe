import { copyFileSync, existsSync, lstatSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { IndexStoreQuotaError, openIndexStore, type IndexFileRecord, type IndexStore } from '../src/retrieval/index-store.js';
import {
fakeKeyring,
flipByte,
foreignSnapshot,
isolatedHome,
keyringOutage,
markersFoundIn,
regularFilesUnder,
scratchDirectory,
sha256,
type FixtureKeyring,
} from './fixtures/retrieval-index.js';

const DAY_MS = 86_400_000;

function records(count: number, label = 'record'): IndexFileRecord[] {
return Array.from({ length: count }, (_, index) => ({
  path: `src/${label}-${index}.ts`,
  sha256: sha256(`${label} ${index}`),
  chunks: [{ startLine: 1, endLine: 40, terms: [`${label}`, `term${index}`] }, { startLine: 31, endLine: 52, terms: ['overlap'] }],
}));
}

async function openStore(options: { root?: string; keyring?: FixtureKeyring; maxBytes?: number; now?: () => number } = {}): Promise<IndexStore> {
const store = await openIndexStore({
  root: options.root ?? scratchDirectory('workspaces'),
  keyringOperation: options.keyring ?? fakeKeyring(),
  maxBytes: options.maxBytes,
  now: options.now,
});
if (!store) throw new Error('fixture keyring did not yield an index store');
return store;
}

it('returns the saved per-file records after the store is reopened', async () => {
  const root = scratchDirectory('workspaces');
  const keyring = fakeKeyring();
  const saved = records(3);
  await (await openStore({ root, keyring })).save(saved);
  const reopened = await openStore({ root, keyring });

  const result = await reopened.load();

  expect(result).toEqual({ status: 'loaded', records: saved });
});

it('reports a missing snapshot before the first save', async () => {
  const store = await openStore();

  const result = await store.load();

  expect(result).toEqual({ status: 'missing' });
});

it('keeps the snapshot under a keyed directory below the app home retrieval directory', async () => {
  const { retrievalHome } = isolatedHome();
  const root = scratchDirectory('workspaces');
  const store = await openStore({ root });

  await store.save(records(1));

  const directory = dirname(store.snapshotPath);
  expect(realpathSync(dirname(directory))).toBe(realpathSync(retrievalHome));
  expect(basename(directory)).not.toContain(basename(root));
});

it('gives two workspaces separate snapshot directories', async () => {
  const keyring = fakeKeyring();
  const first = await openStore({ keyring });
  const second = await openStore({ keyring });

  await Promise.all([first.save(records(1, 'first')), second.save(records(1, 'second'))]);

  expect(dirname(first.snapshotPath)).not.toBe(dirname(second.snapshotPath));
});

it('writes a private directory and a private snapshot file', async () => {
  const store = await openStore();

  await store.save(records(1));

  expect({
    directory: statSync(dirname(store.snapshotPath)).mode & 0o777,
    snapshot: statSync(store.snapshotPath).mode & 0o777,
  }).toEqual({ directory: 0o700, snapshot: 0o600 });
});

it('replaces the snapshot in place instead of accumulating files', async () => {
  const store = await openStore();
  await store.save(records(2, 'first'));
  const afterFirstSave = readdirSync(dirname(store.snapshotPath)).sort();

  await store.save(records(2, 'second'));

  expect(readdirSync(dirname(store.snapshotPath)).sort()).toEqual(afterFirstSave);
});

it('stores no plaintext path, term or hash from the records', async () => {
  const { appHome } = isolatedHome();
  const store = await openStore();
  const sensitive: IndexFileRecord[] = [{
    path: 'src/ZebraPathMarker41.ts',
    sha256: sha256('hash marker'),
    chunks: [{ startLine: 7, endLine: 9, terms: ['quokkaTermMarker88'] }],
  }];

  await store.save(sensitive);

  expect(markersFoundIn(regularFilesUnder(appHome), ['ZebraPathMarker41', 'quokkaTermMarker88', sha256('hash marker')])).toEqual([]);
});

it.each(['first', 'middle', 'last'] as const)('discards a snapshot whose %s ciphertext byte changed', async position => {
  const store = await openStore();
  await store.save(records(2));
  flipByte(store.snapshotPath, position);

  const result = await store.load();

  expect(result).toEqual({ status: 'discarded' });
});

it('removes a discarded snapshot so the next load starts empty', async () => {
  const store = await openStore();
  await store.save(records(2));
  flipByte(store.snapshotPath, 'middle');
  await store.load();

  const result = await store.load();

  expect(result).toEqual({ status: 'missing' });
});

it('discards a truncated snapshot', async () => {
  const store = await openStore();
  await store.save(records(2));
  writeFileSync(store.snapshotPath, Buffer.alloc(0));

  const result = await store.load();

  expect(result).toEqual({ status: 'discarded' });
});

it('discards a snapshot sealed under another keyring key', async () => {
  const root = scratchDirectory('workspaces');
  const original = await openStore({ root, keyring: fakeKeyring() });
  const otherKey = await openStore({ root, keyring: fakeKeyring() });
  await original.save(records(2));
  await otherKey.save(records(1, 'other'));
  copyFileSync(original.snapshotPath, otherKey.snapshotPath);

  const result = await otherKey.load();

  expect(result).toEqual({ status: 'discarded' });
});

it('discards a snapshot copied from another workspace under the same key', async () => {
  const keyring = fakeKeyring();
  const source = await openStore({ keyring });
  const target = await openStore({ keyring });
  await source.save(records(2, 'source'));
  await target.save(records(1, 'target'));
  copyFileSync(source.snapshotPath, target.snapshotPath);

  const result = await target.load();

  expect(result).toEqual({ status: 'discarded' });
});

it('refuses to follow a symlink placed at the snapshot path', async () => {
  const store = await openStore();
  await store.save(records(1));
  const outside = join(scratchDirectory('outside'), 'planted');
  copyFileSync(store.snapshotPath, outside);
  rmSync(store.snapshotPath);
  symlinkSync(outside, store.snapshotPath);

  const result = await store.load();

  expect(result.status).not.toBe('loaded');
  expect(lstatSync(outside).isFile()).toBe(true);
});

it('yields no store and writes nothing while the keyring is unavailable', async () => {
  const { retrievalHome } = isolatedHome();
  rmSync(retrievalHome, { recursive: true, force: true });

  const store = await openIndexStore({ root: scratchDirectory('workspaces'), keyringOperation: keyringOutage });

  expect(store).toBeNull();
  expect(regularFilesUnder(retrievalHome)).toEqual([]);
});

it.each([
  [30 * DAY_MS - 1, 'loaded'],
  [30 * DAY_MS, 'expired'],
])('reports the snapshot %d ms after its save as %s', async (age, status) => {
  let time = Date.UTC(2026, 10, 20);
  const store = await openStore({ now: () => time });
  await store.save(records(1));
  time += age;

  const result = await store.load();

  expect(result.status).toBe(status);
});

it('rejects a save above the snapshot quota and keeps the previous snapshot', async () => {
  const store = await openStore({ maxBytes: 4096 });
  const previous = records(1, 'small');
  await store.save(previous);

  await expect(store.save(records(400, 'large'))).rejects.toBeInstanceOf(IndexStoreQuotaError);

  await expect(store.load()).resolves.toEqual({ status: 'loaded', records: previous });
});

it('keeps one complete snapshot when two stores of a workspace save at once', async () => {
  const root = scratchDirectory('workspaces');
  const keyring = fakeKeyring();
  const [first, second] = await Promise.all([openStore({ root, keyring }), openStore({ root, keyring })]);
  const firstRecords = records(2000, 'first');
  const secondRecords = records(2000, 'second');

  await Promise.all([first.save(firstRecords), second.save(secondRecords)]);

  const result = await (await openStore({ root, keyring })).load();
  expect([{ status: 'loaded', records: firstRecords }, { status: 'loaded', records: secondRecords }]).toContainEqual(result);
});

it('rejects a save while unexpired snapshots of other workspaces fill the total quota', async () => {
  foreignSnapshot(30 * DAY_MS - 3_600_000);
  const store = await openStore();

  const saved = store.save(records(1));

  await expect(saved).rejects.toBeInstanceOf(IndexStoreQuotaError);
});

it('saves past the total quota when the only other snapshot has expired', async () => {
  foreignSnapshot(30 * DAY_MS + 3_600_000);
  const store = await openStore();

  const saved = store.save(records(1));

  await expect(saved).resolves.toBeUndefined();
});

it('deletes an expired snapshot of another workspace when it saves', async () => {
  const expired = foreignSnapshot(30 * DAY_MS + 3_600_000);
  const store = await openStore();

  await store.save(records(1));

  expect(existsSync(expired)).toBe(false);
});

it.each([
  ['a string in place of the chunk list', { path: 'src/a.ts', sha256: sha256('a'), chunks: 'x'.repeat(40) }],
  ['a long string in place of the chunk list', { path: 'src/a.ts', sha256: sha256('a'), chunks: 'x'.repeat(600_000) }],
  ['a number in place of a record', 42],
])('rejects or discards an authenticated snapshot that holds %s', async (_case, malformed) => {
  const root = scratchDirectory('workspaces');
  const keyring = fakeKeyring();
  await (await openStore({ root, keyring })).save([malformed as unknown as IndexFileRecord]);
  const reopened = await openStore({ root, keyring });

  const outcome = await reopened.load().then(result => result, () => 'rejected');

  expect(['rejected', { status: 'discarded' }]).toContainEqual(outcome);
});
