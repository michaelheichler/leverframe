import { readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openIndexStore } from '../src/retrieval/index-store.js';
import {
  createWorkspaceIndex,
  type IndexHit,
  type IndexSearchResult,
  type ReadPermission,
  type WorkspaceIndex,
  type WorkspaceIndexOptions,
} from '../src/retrieval/workspace-index.js';
import {
  fakeKeyring,
  flipByte,
  foreignSnapshot,
  isolatedHome,
  keyringOutage,
  markersFoundIn,
  recordGitCalls,
  regularFilesUnder,
  scratchDirectory,
  sha256,
  workspaceFixture,
} from './fixtures/retrieval-index.js';

vi.setConfig({ testTimeout: 30_000 });

const allowAll: ReadPermission = () => 'allow';
const SQLITE_HEADER = Buffer.from('SQLite format 3\0');

async function created(root: string, options: Partial<WorkspaceIndexOptions> = {}): Promise<WorkspaceIndex> {
  const index = await createWorkspaceIndex({ root, readPermission: allowAll, keyringOperation: fakeKeyring(), ...options });
  onTestFinished(() => index.close());
  return index;
}

async function launched(root: string, options: Partial<WorkspaceIndexOptions> = {}): Promise<WorkspaceIndex> {
  const index = await created(root, options);
  index.start();
  return index;
}

async function indexed(root: string, options: Partial<WorkspaceIndexOptions> = {}): Promise<WorkspaceIndex> {
  const index = await launched(root, options);
  await index.flush();
  return index;
}

async function indexedAndClosed(root: string, options: Partial<WorkspaceIndexOptions>): Promise<void> {
  await (await indexed(root, options)).close();
}

function sourceLines(contents: string): string[] {
  return contents.replace(/\r?\n$/, '').split(/\r?\n/);
}

function hitPaths(result: IndexSearchResult): string[] {
  return [...new Set<string>(result.hits.map((hit: IndexHit) => hit.path))];
}

function hitCovering(result: IndexSearchResult, path: string, line: string): IndexHit | undefined {
  return result.hits.find((candidate: IndexHit) => candidate.path === path && candidate.text.includes(line));
}

function verifiedHit(path: string, contents: string, span: { startLine: number; endLine: number } = { startLine: 1, endLine: 1 }): IndexHit {
  const { startLine, endLine } = span;
  return { path, startLine, endLine, sha256: sha256(contents), text: sourceLines(contents).slice(startLine - 1, endLine).join('\n') };
}

const targetSource = 'export function refreshExpiredNotice(until: number) {\n  return until;\n}\n';
const fillerFiles = Object.fromEntries(Array.from({ length: 300 }, (_, index) =>
  [`a/file-${String(index).padStart(3, '0')}.ts`, `export const filler${index} = ${index};\n`]));

it('finds an eligible definition in a file sorted after the first 256 paths', async () => {
  const { root } = workspaceFixture({ ...fillerFiles, 'z/target.ts': targetSource });
  const index = await indexed(root);

  const result = await index.search('refresh expired notice');

  expect(result.status).toBe('warm');
  expect(hitPaths(result)).toEqual(['z/target.ts']);
  const hit = hitCovering(result, 'z/target.ts', 'export function refreshExpiredNotice');
  expect(hit).toEqual(verifiedHit('z/target.ts', targetSource, hit));
});

it('answers cold with no hits and writes nothing before the scan is started', async () => {
  const { retrievalHome } = isolatedHome();
  rmSync(retrievalHome, { recursive: true, force: true });
  const { root } = workspaceFixture({ 'z/target.ts': targetSource });
  const index = await created(root);

  const result = await index.search('refresh expired notice');

  expect(result).toEqual({ status: 'cold', hits: [] });
  expect(regularFilesUnder(retrievalHome)).toEqual([]);
});

it.each([
  ['camel case', 'src/notice.ts', 'export function refreshExpiredNotice() {}\n'],
  ['snake case', 'src/notice.py', 'def refresh_expired_notice():\n    pass\n'],
])('matches behaviour words against %s identifiers', async (_style, path, contents) => {
  const { root } = workspaceFixture({ [path]: contents, 'src/other.ts': 'export const unrelated = 1;\n' });
  const index = await indexed(root);

  const result = await index.search('expired notice');

  expect(hitPaths(result)).toEqual([path]);
});

it.each([
  ['a definition above a body mention', { 'a/caller.ts': 'noticeWindow();\n', 'b/window.ts': 'export function noticeWindow() {}\n' }, 'noticeWindow', 'b/window.ts'],
  ['a path match above a body mention', { 'a/notes.ts': '// the billing ledger closes nightly\n', 'src/billing/ledger.ts': 'export const total = 0;\n' }, 'billing ledger', 'src/billing/ledger.ts'],
])('ranks %s', async (_case, files, query, expected) => {
  const { root } = workspaceFixture(files);
  const index = await indexed(root);

  const result = await index.search(query);

  expect(result.hits[0]?.path).toBe(expected);
});

it.each(['"unterminated', 'NEAR(target, 2)', 'target*', 'path:target', 'target OR', '(', '^target', '.*[', 'target AND NOT target'])(
  'treats FTS and regex syntax in %j as literal text',
  async query => {
    const { root } = workspaceFixture({ 'src/target.ts': 'export const target = 1;\n' });
    const index = await indexed(root);

    const result = await index.search(query);

    expect(result.status).toBe('warm');
  },
);

it('reuses every unchanged record on a second launch', async () => {
  const keyringOperation = fakeKeyring();
  const { root } = workspaceFixture({ 'a.ts': 'export const a = 1;\n', 'b.ts': 'export const b = 2;\n', 'c.ts': 'export const c = 3;\n' });
  await indexedAndClosed(root, { keyringOperation });
  const second = await launched(root, { keyringOperation });

  const coverage = await second.flush();

  expect(coverage).toEqual({ eligible: 3, indexed: 0, reused: 3, skipped: 0, persisted: true });
});

async function sameSizeEditWithRestoredMtime() {
  const keyringOperation = fakeKeyring();
  const workspace = workspaceFixture({ 'a.ts': 'export const alphaMarkerOne = 1;\n', 'b.ts': 'export const b = 2;\n', 'c.ts': 'export const c = 3;\n' });
  await indexedAndClosed(workspace.root, { keyringOperation });
  const before = statSync(workspace.target('a.ts'));
  const edited = 'export const omegaMarkerTwo = 1;\n';
  workspace.write('a.ts', edited);
  utimesSync(workspace.target('a.ts'), before.atime, before.mtime);
  return { ...workspace, keyringOperation, edited };
}

it('reindexes a same-size edit whose modification time was restored', async () => {
  const { root, keyringOperation } = await sameSizeEditWithRestoredMtime();
  const second = await launched(root, { keyringOperation });

  const coverage = await second.flush();

  expect(coverage).toEqual({ eligible: 3, indexed: 1, reused: 2, skipped: 0, persisted: true });
});

it('stops serving the saved record after a same-size edit with a restored modification time', async () => {
  const { root, keyringOperation } = await sameSizeEditWithRestoredMtime();
  const second = await indexed(root, { keyringOperation });

  const result = await second.search('alphaMarkerOne');

  expect(result.hits).toEqual([]);
});

it('drops a hit whose file changed after indexing', async () => {
  const { root, write } = workspaceFixture({ 'src/target.ts': 'export const staleMarker = 1;\n' });
  const index = await indexed(root);
  write('src/target.ts', 'export const freshMarker = 1;\n');

  const result = await index.search('staleMarker');

  expect(result.hits).toEqual([]);
});

it('indexes the new bytes once a stale hit has queued a refresh', async () => {
  const { root, write } = workspaceFixture({ 'src/target.ts': 'export const staleMarker = 1;\n' });
  const index = await indexed(root);
  const fresh = 'export const freshMarker = 1;\n';
  write('src/target.ts', fresh);
  await index.search('staleMarker');
  await index.flush();

  const result = await index.search('freshMarker');

  const hit = hitCovering(result, 'src/target.ts', 'freshMarker');
  expect(hit).toEqual(verifiedHit('src/target.ts', fresh, hit));
});

it('drops a hit whose file was deleted after indexing', async () => {
  const { root, remove } = workspaceFixture({ 'src/target.ts': 'export const deletedMarker = 1;\n', 'keep.ts': 'export const keep = 1;\n' });
  const index = await indexed(root);
  remove('src/target.ts');

  const result = await index.search('deletedMarker');

  expect(result.hits).toEqual([]);
});

it.each([
  ['the file', (root: string, outside: string) => {
    rmSync(join(root, 'src/target.ts'));
    symlinkSync(join(outside, 'target.ts'), join(root, 'src/target.ts'));
  }],
  ['its parent directory', (root: string, outside: string) => {
    renameSync(join(root, 'src'), join(root, 'moved'));
    symlinkSync(outside, join(root, 'src'), 'dir');
  }],
])('returns nothing after %s is swapped for a symlink to outside bytes', async (_swapped, swap) => {
  const { root } = workspaceFixture({ 'src/target.ts': 'export const swapMarker = 1;\n' });
  const outside = scratchDirectory('outside');
  writeFileSync(join(outside, 'target.ts'), 'export const swapMarker = "OUTSIDE_SECRET_LINE";\n');
  const index = await indexed(root);
  swap(root, outside);

  const result = await index.search('swapMarker');

  expect(result.hits).toEqual([]);
});

it('does not admit an untracked file the agent never touched', async () => {
  const { root, write } = workspaceFixture({ 'keep.ts': 'export const keep = 1;\n' });
  write('notes/untracked.ts', 'export const untrackedMarker = 1;\n');
  const index = await indexed(root);

  const result = await index.search('untrackedMarker');

  expect(result.hits).toEqual([]);
});

it('admits an untracked file once a successful write to it is observed', async () => {
  const { root, write } = workspaceFixture({ 'keep.ts': 'export const keep = 1;\n' });
  const index = await indexed(root);
  const written = 'export const writtenMarker = 1;\n';
  write('notes/new.ts', written);
  index.observe({ kind: 'write', path: 'notes/new.ts' });
  await index.flush();

  const result = await index.search('writtenMarker');

  const hit = hitCovering(result, 'notes/new.ts', 'writtenMarker');
  expect(hit).toEqual(verifiedHit('notes/new.ts', written, hit));
});

it('serves the worktree bytes of a tracked file with uncommitted edits', async () => {
  const { root, write } = workspaceFixture({ 'src/a.ts': 'export const committedMarker = 1;\n' });
  const dirty = 'export const dirtyMarker = 1;\n';
  write('src/a.ts', dirty);
  const index = await indexed(root);

  const result = await index.search('dirtyMarker');

  const hit = hitCovering(result, 'src/a.ts', 'dirtyMarker');
  expect(hit).toEqual(verifiedHit('src/a.ts', dirty, hit));
});

it('admits a staged file that has no commit yet', async () => {
  const { root, write, git } = workspaceFixture({ 'keep.ts': 'export const keep = 1;\n' });
  const staged = 'export const stagedMarker = 1;\n';
  write('src/staged.ts', staged);
  git('add', 'src/staged.ts');
  const index = await indexed(root);

  const result = await index.search('stagedMarker');

  const hit = hitCovering(result, 'src/staged.ts', 'stagedMarker');
  expect(hit).toEqual(verifiedHit('src/staged.ts', staged, hit));
});

it.each(['node_modules/pkg/index.js', 'vendor/lib.ts', 'dist/bundle.js', 'web/app.min.js', '.config/settings.ts',
  'credentials.json', 'deploy/server.pem', 'id_rsa'])('excludes tracked generated, vendor, hidden or credential material at %s', async path => {
  const { root } = workspaceFixture({ [path]: 'const excludedMarker = 1;\n', 'keep.ts': 'export const keep = 1;\n' });
  const index = await indexed(root);

  const result = await index.search('excludedMarker');

  expect(result.hits).toEqual([]);
});

it('does not admit an ignored file even after a read of it is observed', async () => {
  const { root, write } = workspaceFixture({ '.gitignore': 'ignored.ts\n', 'keep.ts': 'export const keep = 1;\n' });
  write('ignored.ts', 'export const ignoredMarker = 1;\n');
  const index = await indexed(root);
  index.observe({ kind: 'read', path: 'ignored.ts' });
  await index.flush();

  const result = await index.search('ignoredMarker');

  expect(result.hits).toEqual([]);
});

it.each(['deny', 'ask'] as const)('excludes a file whose read permission is %s', async decision => {
  const { root } = workspaceFixture({ 'src/plan.ts': 'export const guardedMarker = 1;\n', 'keep.ts': 'export const keep = 1;\n' });
  const decisions: Record<string, 'deny' | 'ask'> = { 'src/plan.ts': decision };
  const index = await indexed(root, { readPermission: (path: string) => decisions[path] ?? 'allow' });

  const result = await index.search('guardedMarker');

  expect(result.hits).toEqual([]);
});

it('drops a hit once read permission is revoked after indexing', async () => {
  const { root } = workspaceFixture({ 'src/plan.ts': 'export const revokedMarker = 1;\n' });
  let decision: 'allow' | 'deny' = 'allow';
  const index = await indexed(root, { readPermission: () => decision });
  decision = 'deny';

  const result = await index.search('revokedMarker');

  expect(result.hits).toEqual([]);
});

it('indexes nothing in a workspace without Git until the agent touches a file', async () => {
  const { root } = workspaceFixture({ 'notes/plan.md': 'sharedNoteMarker\n' }, { git: false });
  const index = await indexed(root);

  const result = await index.search('sharedNoteMarker');

  expect(result.hits).toEqual([]);
});

it('indexes only the file the agent read in a workspace without Git', async () => {
  const { root } = workspaceFixture({ 'notes/plan.md': 'sharedNoteMarker\n', 'notes/other.md': 'sharedNoteMarker\n' }, { git: false });
  const index = await indexed(root);
  index.observe({ kind: 'read', path: 'notes/plan.md' });
  await index.flush();

  const result = await index.search('sharedNoteMarker');

  expect(hitPaths(result)).toEqual(['notes/plan.md']);
});

it.each(['.env', 'credentials.json', 'notes/.hidden.md'])('keeps observed %s out of a workspace without Git', async path => {
  const { root } = workspaceFixture({ [path]: 'observedSecretMarker\n' }, { git: false });
  const index = await indexed(root);
  index.observe({ kind: 'read', path });
  await index.flush();

  const result = await index.search('observedSecretMarker');

  expect(result.hits).toEqual([]);
});

it('ignores an observed path that leaves the workspace root', async () => {
  const { root } = workspaceFixture({ 'keep.md': 'keep\n' }, { git: false });
  const outsideFile = join(scratchDirectory('outside'), 'escape.md');
  writeFileSync(outsideFile, 'escapedMarker\n');
  const index = await indexed(root);
  index.observe({ kind: 'read', path: relative(root, outsideFile) });
  index.observe({ kind: 'read', path: outsideFile });
  await index.flush();

  const result = await index.search('escapedMarker');

  expect(result.hits).toEqual([]);
});

const twoFiles = { 'a.ts': 'export const recoverMarker = 1;\n', 'b.ts': 'export const b = 2;\n' };

it('rebuilds from the workspace when the saved snapshot is corrupt', async () => {
  const keyringOperation = fakeKeyring();
  const { root } = workspaceFixture(twoFiles);
  await indexedAndClosed(root, { keyringOperation });
  flipByte((await openIndexStore({ root, keyringOperation }))!.snapshotPath, 'middle');
  const second = await launched(root, { keyringOperation });

  const coverage = await second.flush();

  expect(coverage).toEqual({ eligible: 2, indexed: 2, reused: 0, skipped: 0, persisted: true });
});

it('rebuilds from the workspace when the keyring holds a different key', async () => {
  const { root } = workspaceFixture(twoFiles);
  await indexedAndClosed(root, { keyringOperation: fakeKeyring() });
  const second = await launched(root, { keyringOperation: fakeKeyring() });

  const coverage = await second.flush();

  expect(coverage).toEqual({ eligible: 2, indexed: 2, reused: 0, skipped: 0, persisted: true });
});

it('serves hits from memory and persists nothing while the keyring is unavailable', async () => {
  const { retrievalHome } = isolatedHome();
  rmSync(retrievalHome, { recursive: true, force: true });
  const { root } = workspaceFixture(twoFiles);
  const index = await indexed(root, { keyringOperation: keyringOutage });

  const result = await index.search('recoverMarker');

  const hit = hitCovering(result, 'a.ts', 'recoverMarker');
  expect(hit).toEqual(verifiedHit('a.ts', twoFiles['a.ts'], hit));
  expect(regularFilesUnder(retrievalHome)).toEqual([]);
});

it('leaves one reusable snapshot when two launches index a workspace at once', async () => {
  const keyringOperation = fakeKeyring();
  const { root } = workspaceFixture({ ...twoFiles, 'c.ts': 'export const c = 3;\n' });
  const launches = await Promise.all([launched(root, { keyringOperation }), launched(root, { keyringOperation })]);
  await Promise.all(launches.map((index: WorkspaceIndex) => index.flush()));
  await Promise.all(launches.map((index: WorkspaceIndex) => index.close()));
  const third = await launched(root, { keyringOperation });

  const coverage = await third.flush();

  expect(coverage).toEqual({ eligible: 3, indexed: 0, reused: 3, skipped: 0, persisted: true });
});

it('evicts the worker after the idle lifetime passes', async () => {
  const { root } = workspaceFixture(twoFiles);
  const index = await indexed(root, { idleMs: 100 });

  await vi.waitFor(() => expect(index.state()).toBe('evicted'), { timeout: 5_000, interval: 25 });

  expect(index.state()).toBe('evicted');
});

it('restores an evicted index from its snapshot on the next search', async () => {
  const { root } = workspaceFixture(twoFiles);
  const index = await indexed(root, { idleMs: 100 });
  await vi.waitFor(() => expect(index.state()).toBe('evicted'), { timeout: 5_000, interval: 25 });
  await index.search('recoverMarker');

  const coverage = await index.flush();

  expect(coverage).toEqual({ eligible: 2, indexed: 0, reused: 2, skipped: 0, persisted: true });
});

function sizedSource(bytes: number): string {
  const head = 'export const sizeMarker = 1;\n';
  const line = `// ${'x'.repeat(60)}\n`;
  const body = line.repeat(Math.floor((bytes - head.length) / line.length));
  return head + body + 'x'.repeat(bytes - head.length - body.length);
}

it.each([
  [64 * 1024, ['big.ts'], 0],
  [64 * 1024 + 1, [], 1],
])('applies the 64 KiB file cap to a %d byte file', async (bytes, paths, skipped) => {
  const { root } = workspaceFixture({ 'big.ts': sizedSource(bytes), 'keep.ts': 'export const keep = 1;\n' });
  const index = await launched(root);
  const coverage = await index.flush();

  const result = await index.search('sizeMarker');

  expect({ paths: hitPaths(result), skipped: coverage.skipped }).toEqual({ paths, skipped });
});

const quotaFiles = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`src/file-${index}.ts`, `export const quota${index} = ${index};\n`]));

it('persists the records held under the snapshot quota and reuses them on the next launch', async () => {
  const keyringOperation = fakeKeyring();
  const { root } = workspaceFixture(quotaFiles);
  const first = await launched(root, { keyringOperation, maxSnapshotBytes: 512 });
  const firstCoverage = await first.flush();
  await first.close();
  const second = await launched(root, { keyringOperation, maxSnapshotBytes: 512 });

  const coverage = await second.flush();

  expect(firstCoverage.skipped).toBeGreaterThan(0);
  expect({ first: firstCoverage, counted: firstCoverage.indexed + firstCoverage.skipped, second: coverage }).toEqual({
    first: { eligible: 20, indexed: firstCoverage.indexed, reused: 0, skipped: firstCoverage.skipped, persisted: true },
    counted: 20,
    second: { eligible: 20, indexed: 0, reused: firstCoverage.indexed, skipped: firstCoverage.skipped, persisted: true },
  });
});

it('reports an unpersisted index when the snapshot save fails over the total quota', async () => {
  foreignSnapshot(0);
  const { root } = workspaceFixture(twoFiles);
  const index = await launched(root);

  const coverage = await index.flush();

  expect(coverage).toEqual({ eligible: 2, indexed: 2, reused: 0, skipped: 0, persisted: false });
});

it('leaves no plaintext source, path or SQLite file outside the workspace', async () => {
  const { home } = isolatedHome();
  const { root } = workspaceFixture({ 'src/ZebraPathMarker41.ts': 'export const quokkaIdentifierMarker88 = "PLAINTEXT_BODY_MARKER_7c1";\n' });
  const index = await indexed(root);
  await index.search('quokkaIdentifierMarker88');

  await index.close();

  const files = regularFilesUnder(home, [join(home, 'workspaces'), join(home, 'outside')]);
  expect({
    leaked: markersFoundIn(files, ['ZebraPathMarker41', 'quokkaIdentifierMarker88', 'PLAINTEXT_BODY_MARKER_7c1']),
    databases: files.filter(path => readFileSync(path).subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)),
    sidecars: files.filter(path => /(?:-wal|-shm|-journal|\.db|\.sqlite3?)$/.test(path)),
  }).toEqual({ leaked: [], databases: [], sidecars: [] });
});

it('adds no files inside the workspace', async () => {
  const { root } = workspaceFixture({ 'src/a.ts': 'export const a = 1;\n', 'README.md': 'readme\n' });
  const index = await indexed(root);

  await index.close();

  expect(regularFilesUnder(root, [join(root, '.git')]).map(path => relative(root, path)).sort()).toEqual(['README.md', 'src/a.ts']);
});

it('answers a warm search without starting git', async () => {
  const { root } = workspaceFixture(twoFiles);
  const gitCalls = recordGitCalls();
  const index = await indexed(root);
  const callsBeforeSearch = gitCalls().length;

  const result = await index.search('recoverMarker');

  expect({ status: result.status, paths: hitPaths(result), scanUsedGit: callsBeforeSearch > 0, searchCalls: gitCalls().slice(callsBeforeSearch) })
    .toEqual({ status: 'warm', paths: ['a.ts'], scanUsedGit: true, searchCalls: [] });
});

const durableFiles = {
  'src/durable-io.ts': 'export function durableAtomicWrite(path: string) {\n  createMissingDirectory(path);\n}\n',
  'src/notes.ts': '// why does the cache fail when the token is missing\nexport const notes = 1;\n',
  'src/other.ts': 'export const unrelated = 1;\n',
};

it('finds a definition from a full sentence question', async () => {
  const { root } = workspaceFixture(durableFiles);
  const index = await indexed(root);

  const result = await index.search('why does the durable atomic write fail when the directory is missing');

  expect(result.hits[0]?.path).toBe('src/durable-io.ts');
});

it('matches nothing for a query made only of common English stopwords', async () => {
  const { root } = workspaceFixture({ 'src/notes.ts': '// the end of the line and the rest\nexport const notes = 1;\n' });
  const index = await indexed(root);

  const result = await index.search('the and of');

  expect(result).toEqual({ status: 'warm', hits: [] });
});

const PROCESS_WORKER_LIMIT = 4;

async function occupyWorkerSlots(count: number): Promise<WorkspaceIndex[]> {
  return Promise.all(Array.from({ length: count }, () => indexed(workspaceFixture(twoFiles).root)));
}

it('reports limited and answers cold without scanning once the process worker limit is reached', async () => {
  await occupyWorkerSlots(PROCESS_WORKER_LIMIT);
  const extra = await launched(workspaceFixture(twoFiles).root);

  const result = await extra.search('recoverMarker');

  expect({ result, state: extra.state() }).toEqual({ result: { status: 'cold', hits: [] }, state: 'limited' });
});

it('serves a limited index once another workspace frees its worker', async () => {
  const first = await indexed(workspaceFixture(twoFiles).root);
  await occupyWorkerSlots(PROCESS_WORKER_LIMIT - 1);
  const extra = await launched(workspaceFixture(twoFiles).root);
  await first.close();
  await extra.search('recoverMarker');
  await extra.flush();

  const result = await extra.search('recoverMarker');

  expect(hitPaths(result)).toEqual(['a.ts']);
});

it('counts every handle on one real workspace root as a single worker', async () => {
  const { root } = workspaceFixture(twoFiles);
  const alias = join(scratchDirectory('outside'), 'alias');
  symlinkSync(root, alias, 'dir');
  await Promise.all([root, alias, root, alias].map(path => indexed(path)));
  const other = await indexed(workspaceFixture(twoFiles).root);

  const result = await other.search('recoverMarker');

  expect({ paths: hitPaths(result), state: other.state() }).toEqual({ paths: ['a.ts'], state: 'ready' });
});

it('keeps serving the other handle after one handle of a shared workspace closes', async () => {
  const { root } = workspaceFixture(twoFiles);
  const [first, second] = await Promise.all([indexed(root), indexed(root)]);
  await first.close();

  const result = await second.search('recoverMarker');

  expect(hitPaths(result)).toEqual(['a.ts']);
});

it('releases a shared worker only once when the same handle closes twice', async () => {
  const { root } = workspaceFixture(twoFiles);
  const [first, second] = await Promise.all([indexed(root), indexed(root)]);
  await first.close();
  await first.close();

  const result = await second.search('recoverMarker');

  expect(hitPaths(result)).toEqual(['a.ts']);
});

it('stays unavailable without node:sqlite and never restarts the scan', async () => {
  const { root } = workspaceFixture(twoFiles);
  vi.stubEnv('NODE_OPTIONS', '--no-experimental-sqlite');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const index = await indexed(root);
  vi.unstubAllEnvs();

  const result = await index.search('recoverMarker');
  await index.flush();

  expect({ hits: result.hits, state: index.state() }).toEqual({ hits: [], state: 'unavailable' });
});
