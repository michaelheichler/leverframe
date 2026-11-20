import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { rankLocations, type RankCandidate } from '../src/retrieval/rank-locations.js';
import { createTurnSignals, type ToolPair } from '../src/retrieval/turn-signals.js';
import { createWorkspaceIndex } from '../src/retrieval/workspace-index.js';
import { fakeKeyring, scratchDirectory, workspaceFixture } from './fixtures/retrieval-index.js';
import {
  bashPair, candidate, editPair, grepPair, paths, readPair, spans, vitestFailure,
} from './fixtures/retrieval-signals.js';

vi.setConfig({ testTimeout: 30_000 });

const SESSION = 'session-a';
const QUERY = 'notice window';

function shortlist(): RankCandidate[] {
  return [
    candidate('src/a.ts', 9), candidate('src/b.ts', 8), candidate('src/c.ts', 7, { text: 'export function noticeGate() {}' }),
    candidate('src/d.ts', 6), candidate('src/e.ts', 5),
  ];
}

function learned(...pairs: ((root: string) => ToolPair)[]) {
  const root = scratchDirectory('workspaces');
  const signals = createTurnSignals({ root });
  pairs.forEach(pair => signals.record(pair(root)));
  return signals.snapshot(SESSION);
}

const read = (path: string, id: string, range?: { offset: number; limit: number }) =>
  (root: string) => readPair(SESSION, id, join(root, path), range);
const edited = (path: string, id: string) => (root: string) => editPair(SESSION, id, join(root, path));
const grepped = (pattern: string, path: string, id: string) =>
  (root: string) => grepPair(SESSION, id, pattern, `${join(root, path)}:1:match`);
const failedTest = (frame: string, id: string) =>
  () => bashPair(SESSION, id, 'pnpm test', vitestFailure('tests/x.test.ts', 'expires', [frame]), true);

it('keeps the lexical order when nothing was learned', () => {
  const ranked = rankLocations({ query: QUERY, candidates: shortlist().reverse() });

  expect(paths(ranked)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts']);
});

it('orders equal lexical scores by UTF-8 path bytes and then by start line', () => {
  const tied = [
    candidate('src/😀.ts', 4), candidate('src/a.ts', 4, { startLine: 41 }), candidate('src/｡.ts', 4),
    candidate('src/a.ts', 4, { startLine: 1 }), candidate('src/Z.ts', 4),
  ];

  const ranked = rankLocations({ query: QUERY, candidates: tied });

  expect(spans(ranked)).toEqual(['src/Z.ts:1', 'src/a.ts:1', 'src/a.ts:41', 'src/｡.ts:1', 'src/😀.ts:1']);
});

it('moves a file the agent read above an unread file ranked just above it', () => {
  const ranked = rankLocations({ query: QUERY, candidates: shortlist(), signals: learned(read('src/b.ts', 'toolu_1')) });

  expect(paths(ranked).slice(0, 3)).toEqual(['src/b.ts', 'src/a.ts', 'src/c.ts']);
});

it('lets an edited file pass a file that was only read', () => {
  const signals = learned(read('src/b.ts', 'toolu_1'), edited('src/c.ts', 'toolu_2'));

  const ranked = rankLocations({ query: QUERY, candidates: shortlist(), signals });

  expect(paths(ranked).slice(0, 3)).toEqual(['src/c.ts', 'src/b.ts', 'src/a.ts']);
});

it('moves a path that a Grep result confirmed', () => {
  const signals = learned(grepped('unrelatedWord', 'src/b.ts', 'toolu_1'));

  const ranked = rankLocations({ query: QUERY, candidates: shortlist(), signals });

  expect(paths(ranked).slice(0, 2)).toEqual(['src/b.ts', 'src/a.ts']);
});

it('moves a location whose text holds a term from a Grep pattern', () => {
  const signals = learned(root => grepPair(SESSION, 'toolu_1', 'noticeGate', join(root, 'src/elsewhere.md')));

  const ranked = rankLocations({ query: QUERY, candidates: shortlist(), signals });

  expect(paths(ranked).slice(0, 3)).toEqual(['src/c.ts', 'src/a.ts', 'src/b.ts']);
});

it('moves the file a failing test points at', () => {
  const ranked = rankLocations({ query: QUERY, candidates: shortlist(), signals: learned(failedTest('src/b.ts:12:3', 'toolu_1')) });

  expect(paths(ranked).slice(0, 2)).toEqual(['src/b.ts', 'src/a.ts']);
});

it.each([
  ['a failing test line', failedTest('src/a.ts:57:9', 'toolu_1')],
  ['a ranged Read', read('src/a.ts', 'toolu_1', { offset: 61, limit: 10 })],
])('prefers the span of a file that contains %s', (_case, pair) => {
  const sameFile = [candidate('src/a.ts', 9, { startLine: 1, endLine: 40 }), candidate('src/a.ts', 8, { startLine: 31, endLine: 70 })];

  const ranked = rankLocations({ query: QUERY, candidates: sameFile, signals: learned(pair) });

  expect(spans(ranked)).toEqual(['src/a.ts:31', 'src/a.ts:1']);
});

it('moves a location at most two places up, however many signals point at it', () => {
  const signals = learned(read('src/e.ts', 'toolu_1'), edited('src/e.ts', 'toolu_2'),
    grepped('noticeWindow', 'src/e.ts', 'toolu_3'), failedTest('src/e.ts:3:1', 'toolu_4'));

  const ranked = rankLocations({ query: QUERY, candidates: shortlist(), signals });

  expect(paths(ranked)).toEqual(['src/a.ts', 'src/b.ts', 'src/e.ts', 'src/c.ts', 'src/d.ts']);
});

it('keeps an exact path named in the prompt first, above any learned boost', () => {
  const candidates = [candidate('src/a.ts', 9), candidate('src/b.ts', 8), candidate('src/c.ts', 7)];
  const signals = learned(edited('src/c.ts', 'toolu_1'), read('src/c.ts', 'toolu_2'));

  const ranked = rankLocations({ query: 'the expiry in src/a.ts is wrong', candidates, signals });

  expect(paths(ranked)).toEqual(['src/a.ts', 'src/c.ts', 'src/b.ts']);
});

it('never adds a learned path that the lexical shortlist did not contain', () => {
  const signals = learned(edited('src/other.ts', 'toolu_1'), read('src/other.ts', 'toolu_2'));

  const ranked = rankLocations({ query: QUERY, candidates: shortlist(), signals });

  expect(paths(ranked)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts']);
});

it('leaves the caller shortlist untouched', () => {
  const candidates = shortlist();
  const before = structuredClone(candidates);

  rankLocations({ query: QUERY, candidates, signals: learned(edited('src/e.ts', 'toolu_1')) });

  expect(candidates).toEqual(before);
});

it('never ranks a learned path that the read permission denies', async () => {
  const { root, write } = workspaceFixture({ 'src/notice.ts': 'export function noticeWindow() {}\n' });
  const index = await createWorkspaceIndex({
    root, keyringOperation: fakeKeyring(), readPermission: path => (path === 'src/secret-notice.ts' ? 'deny' : 'allow'),
  });
  onTestFinished(() => index.close());
  index.start();
  await index.flush();
  write('src/secret-notice.ts', 'export function noticeWindowSecret() {}\n');
  const signals = createTurnSignals({ root, index });
  signals.record(readPair(SESSION, 'toolu_1', join(root, 'src/secret-notice.ts')));
  signals.record(editPair(SESSION, 'toolu_2', join(root, 'src/secret-notice.ts')));
  await index.flush();
  const { hits } = await index.search('notice window');
  const candidates = hits.map((hit, position) => ({ ...hit, lexical: hits.length - position }));

  const ranked = rankLocations({ query: 'notice window', candidates, signals: signals.snapshot(SESSION) });

  expect(paths(ranked)).toEqual(['src/notice.ts']);
});

it.each(['src/c.ts:12', 'src/c.ts:10-20'])('treats %s in the prompt as a named exact path', reference => {
  const candidates = [candidate('src/a.ts', 9), candidate('src/b.ts', 8), candidate('src/c.ts', 7)];

  const ranked = rankLocations({ query: `the expiry at ${reference} is wrong`, candidates });

  expect(paths(ranked)).toEqual(['src/c.ts', 'src/a.ts', 'src/b.ts']);
});
