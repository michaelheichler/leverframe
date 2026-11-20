import { join } from 'node:path';
import { symlinkSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createWorkspaceIndex, type ReadPermission, type WorkspaceIndex } from '../src/retrieval/workspace-index.js';
import { fakeKeyring, recordGitCalls, scratchDirectory, workspaceFixture } from './fixtures/retrieval-index.js';

vi.setConfig({ testTimeout: 30_000 });

async function indexed(root: string, readPermission: ReadPermission = () => 'allow'): Promise<WorkspaceIndex> {
  const index = await createWorkspaceIndex({ root, readPermission, keyringOperation: fakeKeyring() });
  onTestFinished(() => index.close());
  index.start();
  await index.flush();
  return index;
}

const filler = (count: number) => Array.from({ length: count }, (_, line) => `const v${line} = ${line};`);

it.each([
  ['retrying', 'src/retry.ts'],
  ['processes', 'src/lock.ts'],
])('finds a file by the stem of the query word %s', async (query, path) => {
  const { root } = workspaceFixture({
    'src/retry.ts': 'export function retry() {}\n',
    'src/lock.ts': 'export function holdLock(process: number) { return process; }\n',
    'src/other.ts': 'export const unrelated = 1;\n',
  });
  const index = await indexed(root);

  const result = await index.search(query);

  expect(result.hits.map(hit => hit.path)).toEqual([path]);
});

it('shortlists one span per file, the one that defines the term', async () => {
  const book = ['// ledger notes kept here', ...filler(198), 'export function ledger() {}', ...filler(60)].join('\n') + '\n';
  const { root } = workspaceFixture({ 'src/book.ts': book, 'src/total.ts': 'export const ledgerTotal = 0;\n' });
  const index = await indexed(root);

  const { hits } = await index.shortlist('ledger');

  expect(hits.map(hit => `${hit.path}:${hit.startLine}`).sort()).toEqual(['src/book.ts:181', 'src/total.ts:1']);
});

it('fills the shortlist with twelve distinct files when one large file matches in every span', async () => {
  const entries = Object.fromEntries(Array.from({ length: 15 }, (_, rank) => [
    `src/entry-${String(rank).padStart(2, '0')}.ts`,
    `export const x = 0; // ledger ${Array.from({ length: 30 }, (_, word) => `w${rank}x${word}`).join(' ')}\n`,
  ]));
  const { root } = workspaceFixture({ 'src/ledger/ledger-book.ts': filler(1500).join('\n') + '\n', ...entries });
  const index = await indexed(root);

  const { hits } = await index.shortlist('ledger');

  const files = hits.map(hit => hit.path);
  expect({ count: files.length, distinct: new Set(files).size, first: files[0] })
    .toEqual({ count: 12, distinct: 12, first: 'src/ledger/ledger-book.ts' });
});

it('scans a root once for every handle on it, symlink aliases included', async () => {
  const { root } = workspaceFixture({ 'src/a.ts': 'export function closeLedger() {}\n' });
  const alias = join(scratchDirectory('outside'), 'alias');
  symlinkSync(root, alias, 'dir');
  const gitCalls = recordGitCalls();
  await indexed(root);
  await indexed(alias);
  const last = await indexed(root);

  const result = await last.search('ledger');

  const inventories = gitCalls().filter(call => call.includes('ls-files') && call.includes('--ignored'));
  expect({ inventories: inventories.length, status: result.status, hits: result.hits.map(hit => hit.path) })
    .toEqual({ inventories: 1, status: 'warm', hits: ['src/a.ts'] });
});

it('gives a later handle the files its own permission allows when the first handle denied them', async () => {
  const { root } = workspaceFixture({
    'a/close.ts': 'export function closeLedger() {}\n',
    'b/private.ts': 'export function privateLedger() {}\n',
  });
  const narrow = await indexed(root, path => path.startsWith('b/') ? 'deny' : 'allow');
  const wide = await indexed(root);

  const [narrowResult, wideResult] = await Promise.all([narrow.search('ledger'), wide.search('ledger')]);

  expect({ narrow: narrowResult.hits.map(hit => hit.path).sort(), wide: wideResult.hits.map(hit => hit.path).sort() })
    .toEqual({ narrow: ['a/close.ts'], wide: ['a/close.ts', 'b/private.ts'] });
});
