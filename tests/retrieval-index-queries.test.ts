import { expect, it, onTestFinished, vi } from 'vitest';
import {
  createWorkspaceIndex,
  type IndexHit,
  type ReadPermission,
  type WorkspaceIndex,
  type WorkspaceIndexOptions,
} from '../src/retrieval/workspace-index.js';
import { fakeKeyring, sha256, workspaceFixture } from './fixtures/retrieval-index.js';

vi.setConfig({ testTimeout: 30_000 });

const allowAll: ReadPermission = () => 'allow';

async function indexed(root: string, options: Partial<WorkspaceIndexOptions> = {}): Promise<WorkspaceIndex> {
  const index = await createWorkspaceIndex({ root, readPermission: allowAll, keyringOperation: fakeKeyring(), ...options });
  onTestFinished(() => index.close());
  index.start();
  await index.flush();
  return index;
}

function denying(prefix: string): ReadPermission {
  return path => path.startsWith(prefix) ? 'deny' : 'allow';
}

const archiveSource = 'export function archiveLedger() {}\n' +
  Array.from({ length: 600 }, (_, line) => `export const fillerValue${line} = ${line};\n`).join('');
const ledgerFiles = {
  'a/close.ts': 'export function closeLedger() {}\n',
  'b/private.ts': 'export function privateLedger() {}\n',
  'c/archive.ts': archiveSource,
};

function verifiedPaths(hits: readonly IndexHit[]): { path: string; sha256: string }[] {
  return hits.map(hit => ({ path: hit.path, sha256: hit.sha256 })).sort((left, right) => left.path.localeCompare(right.path));
}

function expectedPaths(...paths: (keyof typeof ledgerFiles)[]): { path: string; sha256: string }[] {
  return paths.map(path => ({ path, sha256: sha256(ledgerFiles[path]) }));
}

it('answers overlapping searches from two handles on one root with each handle\'s permission and snapshot cap', async () => {
  const { root } = workspaceFixture(ledgerFiles);
  const wide = await indexed(root, { readPermission: denying('none/'), idleMs: 60_000 });
  const narrow = await indexed(root, { readPermission: denying('b/'), idleMs: 120_000, maxSnapshotBytes: 8 * 1024 });

  const [wideResult, narrowResult] = await Promise.all([wide.search('ledger'), narrow.search('ledger')]);

  expect({
    wide: { status: wideResult.status, hits: verifiedPaths(wideResult.hits) },
    narrow: { status: narrowResult.status, hits: verifiedPaths(narrowResult.hits) },
  }).toEqual({
    wide: { status: 'warm', hits: expectedPaths('a/close.ts', 'b/private.ts', 'c/archive.ts') },
    narrow: { status: 'warm', hits: expectedPaths('a/close.ts') },
  });
});

it('keeps each handle\'s idle lifetime after overlapping searches on one root', async () => {
  const { root } = workspaceFixture(ledgerFiles);
  const brief = await indexed(root, { idleMs: 200 });
  const lasting = await indexed(root, { idleMs: 600_000 });
  await Promise.all([brief.search('ledger'), lasting.search('ledger')]);

  await vi.waitFor(() => expect(brief.state()).toBe('evicted'), { timeout: 5_000, interval: 25 });

  expect({ brief: brief.state(), lasting: lasting.state() }).toEqual({ brief: 'evicted', lasting: 'ready' });
});

const rankedFiles = Object.fromEntries(Array.from({ length: 6 }, (_, rank) => [
  `src/entry-${rank}.ts`,
  `export const ledgerTotal = 0; // ${Array.from({ length: rank * 4 }, (_, word) => `note${rank}w${word}`).join(' ')}\n`,
]));

it('shortlists more than three verified hits in descending lexical order', async () => {
  const { root } = workspaceFixture(rankedFiles);
  const index = await indexed(root);

  const shortlist = await index.shortlist('ledger');

  const scores = shortlist.hits.map(hit => hit.lexical);
  expect({
    status: shortlist.status,
    hits: verifiedPaths(shortlist.hits),
    distinctScores: new Set(scores).size,
    scores,
  }).toEqual({
    status: 'warm',
    hits: Object.keys(rankedFiles).sort().map(path => ({ path, sha256: sha256(rankedFiles[path]!) })),
    distinctScores: 6,
    scores: [...scores].sort((left, right) => right - left),
  });
});

it('keeps search to the top three shortlisted hits without their scores', async () => {
  const { root } = workspaceFixture(rankedFiles);
  const index = await indexed(root);
  const shortlist = await index.shortlist('ledger');

  const search = await index.search('ledger');

  expect(search).toEqual({
    status: 'warm',
    hits: shortlist.hits.slice(0, 3).map(({ lexical: _score, ...hit }) => hit),
  });
});
