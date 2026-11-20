import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createTurnSignals, type TurnSignalSnapshot, type TurnSignals } from '../src/retrieval/turn-signals.js';
import { createWorkspaceIndex } from '../src/retrieval/workspace-index.js';
import { fakeKeyring, scratchDirectory, sha256, workspaceFixture } from './fixtures/retrieval-index.js';
import {
  bashPair, editPair, grepPair, readPair, toolPair, vitestFailure, writePair,
} from './fixtures/retrieval-signals.js';

vi.setConfig({ testTimeout: 30_000 });

const SESSION = 'session-a';

function workspace() {
  const root = scratchDirectory('workspaces');
  return { root, signals: createTurnSignals({ root }) };
}

const pathsIn = (snapshot: TurnSignalSnapshot) => snapshot.paths.map(entry => entry.path).sort();
const weightOf = (snapshot: TurnSignalSnapshot, path: string) =>
  snapshot.paths.find(entry => entry.path === path)?.weight ?? 0;

function advance(signals: TurnSignals, turns: number, sessionId = SESSION) {
  Array.from({ length: turns }).forEach(() => signals.beginTurn(sessionId));
}

async function indexedWorkspace(files: Record<string, string>) {
  const fixture = workspaceFixture(files);
  const index = await createWorkspaceIndex({ root: fixture.root, readPermission: () => 'allow', keyringOperation: fakeKeyring() });
  onTestFinished(() => index.close());
  index.start();
  await index.flush();
  return { ...fixture, index, signals: createTurnSignals({ root: fixture.root, index }) };
}

it('records a successful Read of a file inside the workspace under its workspace-relative path', () => {
  const { root, signals } = workspace();

  signals.record(readPair(SESSION, 'toolu_1', join(root, 'src/notice.ts')));

  expect(pathsIn(signals.snapshot(SESSION))).toEqual(['src/notice.ts']);
});

it.each([['Edit', editPair], ['Write', writePair]] as const)('gives a successful %s more weight than a Read', (_tool, pair) => {
  const { root, signals } = workspace();
  signals.record(readPair(SESSION, 'toolu_1', join(root, 'src/read.ts')));

  signals.record(pair(SESSION, 'toolu_2', join(root, 'src/changed.ts')));

  const snapshot = signals.snapshot(SESSION);
  expect(weightOf(snapshot, 'src/changed.ts')).toBeGreaterThan(weightOf(snapshot, 'src/read.ts'));
});

it.each([
  ['Read', (root: string) => ({ ...readPair(SESSION, 'toolu_1', join(root, 'src/a.ts')), isError: true })],
  ['Edit', (root: string) => ({ ...editPair(SESSION, 'toolu_1', join(root, 'src/a.ts')), isError: true })],
  ['Write', (root: string) => ({ ...writePair(SESSION, 'toolu_1', join(root, 'src/a.ts')), isError: true })],
  ['Grep', (root: string) => ({ ...grepPair(SESSION, 'toolu_1', 'noticeWindow', `${root}/src/a.ts:3:noticeWindow()`), isError: true })],
])('adds no weight for a failed %s', (_tool, failed) => {
  const { root, signals } = workspace();

  signals.record(failed(root));

  expect(signals.snapshot(SESSION)).toEqual({ paths: [], terms: [] });
});

it('takes literal words from a Grep pattern and the confirmed result paths, never the pattern itself', () => {
  const { root, signals } = workspace();
  const output = [`${root}/src/notice.ts:12:export function refreshExpiredNotice() {`, `${root}/src/window.ts:4:notice_window(1)`].join('\n');

  signals.record(grepPair(SESSION, 'toolu_1', 'refreshExpired.*Notice|\\bnotice_window\\(', output));

  const snapshot = signals.snapshot(SESSION);
  expect({ paths: pathsIn(snapshot), terms: snapshot.terms }).toEqual({
    paths: ['src/notice.ts', 'src/window.ts'],
    terms: ['refreshexpired', 'notice', 'notice_window'],
  });
});

it('reads Grep paths from the files-with-matches listing and skips its summary line', () => {
  const { root, signals } = workspace();

  signals.record(toolPair(SESSION, 'toolu_1', 'Grep', { pattern: 'notice', output_mode: 'files_with_matches' },
    `Found 2 files\n${root}/src/a.ts\n${root}/src/b.ts`));

  expect(pathsIn(signals.snapshot(SESSION))).toEqual(['src/a.ts', 'src/b.ts']);
});

it('keeps at most eight terms from one Grep pattern', () => {
  const { signals } = workspace();
  const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];

  signals.record(grepPair(SESSION, 'toolu_1', words.join('|'), ''));

  expect(signals.snapshot(SESSION).terms).toEqual(words.slice(0, 8));
});

it('keeps at most the first four paths from one Grep result', () => {
  const { root, signals } = workspace();
  const listed = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => `src/${name}.ts`);

  signals.record(grepPair(SESSION, 'toolu_1', 'notice', listed.map(path => `${root}/${path}:1:notice`).join('\n')));

  expect(pathsIn(signals.snapshot(SESSION))).toEqual(listed.slice(0, 4));
});

it('inspects only the first 8 KiB of a Grep result', () => {
  const { root, signals } = workspace();
  const output = [`${root}/src/early.ts:1:notice`, `${root}/src/filler.ts:2:${'x'.repeat(8192)}`, `${root}/src/late.ts:3:notice`].join('\n');

  signals.record(grepPair(SESSION, 'toolu_1', 'notice', output));

  expect(pathsIn(signals.snapshot(SESSION))).not.toContain('src/late.ts');
});

it('takes workspace paths, line numbers and title words from a failed test run', () => {
  const { root, signals } = workspace();
  const output = vitestFailure('tests/notice.test.ts', 'notice window > expires when the notice ends',
    [`${root}/src/notice.ts:57:9`, 'tests/notice.test.ts:12:17']);

  signals.record(bashPair(SESSION, 'toolu_1', 'pnpm exec vitest run tests/notice.test.ts', output, true));

  const snapshot = signals.snapshot(SESSION);
  expect(pathsIn(snapshot)).toEqual(['src/notice.ts', 'tests/notice.test.ts']);
  expect(snapshot.paths.find(entry => entry.path === 'src/notice.ts')?.ranges).toEqual([{ startLine: 57, endLine: 57 }]);
  expect(snapshot.terms).toEqual(expect.arrayContaining(['expires', 'window']));
  expect(snapshot.terms.length).toBeLessThanOrEqual(8);
});

it('ignores a failed-test frame that lies beyond the first 8 KiB of the output', () => {
  const { signals } = workspace();
  const output = vitestFailure('tests/notice.test.ts', 'expires', ['x'.repeat(8192), 'src/late.ts:57:9']);

  signals.record(bashPair(SESSION, 'toolu_1', 'pnpm test', output, true));

  expect(pathsIn(signals.snapshot(SESSION))).toEqual(['tests/notice.test.ts']);
});

it.each([
  ['a failed command that is not a test run', 'cat: src/notice.ts:3: No such file or directory', true],
  ['a passing command that prints a test report', vitestFailure('tests/notice.test.ts', 'expires', ['src/notice.ts:57:9']), false],
  ['a listing of files', 'src/notice.ts\nsrc/window.ts:12', false],
])('treats %s as no file authority', (_case, output, isError) => {
  const { signals } = workspace();

  signals.record(bashPair(SESSION, 'toolu_1', 'some command', output, isError));

  expect(signals.snapshot(SESSION)).toEqual({ paths: [], terms: [] });
});

it.each([
  ['an absolute path outside the workspace', (root: string) => readPair(SESSION, 'toolu_1', join(root, '..', 'outside.ts'))],
  ['a system file', () => readPair(SESSION, 'toolu_1', '/etc/hosts')],
  ['a Grep result that climbs out of the workspace', () => grepPair(SESSION, 'toolu_1', 'x', '../outside.ts:1:x')],
])('learns nothing from %s', (_case, pair) => {
  const { root, signals } = workspace();

  signals.record(pair(root));

  expect(pathsIn(signals.snapshot(SESSION))).toEqual([]);
});

it('adds no weight when a retry or a repeated full history replays the same tool-use id', () => {
  const once = workspace();
  const replayed = { root: once.root, signals: createTurnSignals({ root: once.root }) };
  const pair = editPair(SESSION, 'toolu_1', join(once.root, 'src/a.ts'));
  once.signals.record(pair);
  once.signals.beginTurn(SESSION);
  replayed.signals.record(pair);
  replayed.signals.record(pair);
  replayed.signals.beginTurn(SESSION);

  replayed.signals.record(pair);

  expect(replayed.signals.snapshot(SESSION)).toEqual(once.signals.snapshot(SESSION));
});

it('keeps what one session learned out of another session, even under the same tool-use id', () => {
  const { root, signals } = workspace();
  signals.record(readPair('session-a', 'toolu_1', join(root, 'src/a.ts')));

  signals.record(readPair('session-b', 'toolu_1', join(root, 'src/b.ts')));

  expect([pathsIn(signals.snapshot('session-a')), pathsIn(signals.snapshot('session-b')), pathsIn(signals.snapshot('session-c'))])
    .toEqual([['src/a.ts'], ['src/b.ts'], []]);
});

it('counts repeated reads of one path once per human turn', () => {
  const single = workspace();
  const repeated = { root: single.root, signals: createTurnSignals({ root: single.root }) };
  single.signals.record(readPair(SESSION, 'toolu_1', join(single.root, 'src/a.ts')));
  repeated.signals.record(readPair(SESSION, 'toolu_1', join(single.root, 'src/a.ts')));

  repeated.signals.record(readPair(SESSION, 'toolu_2', join(single.root, 'src/a.ts')));

  expect(repeated.signals.snapshot(SESSION)).toEqual(single.signals.snapshot(SESSION));
});

it('adds weight when the same path is read again in a later turn', () => {
  const { root, signals } = workspace();
  signals.record(readPair(SESSION, 'toolu_1', join(root, 'src/a.ts')));
  const firstTurn = weightOf(signals.snapshot(SESSION), 'src/a.ts');
  signals.beginTurn(SESSION);

  signals.record(readPair(SESSION, 'toolu_2', join(root, 'src/a.ts')));

  expect(weightOf(signals.snapshot(SESSION), 'src/a.ts')).toBeGreaterThan(firstTurn);
});

it.each([[1, 1], [3, 1], [4, 0.5], [7, 0.5], [8, 0]])('weighs an observation %i human turns old at %f of its fresh weight', (age, ratio) => {
  const { root, signals } = workspace();
  signals.record(editPair(SESSION, 'toolu_1', join(root, 'src/a.ts')));
  const fresh = weightOf(signals.snapshot(SESSION), 'src/a.ts');

  advance(signals, age);

  expect(weightOf(signals.snapshot(SESSION), 'src/a.ts')).toBe(fresh * ratio);
});

it('drops an observation entirely after eight human turns', () => {
  const { root, signals } = workspace();
  signals.record(grepPair(SESSION, 'toolu_1', 'noticeWindow', `${root}/src/a.ts:1:noticeWindow`));

  advance(signals, 8);

  expect(signals.snapshot(SESSION)).toEqual({ paths: [], terms: [] });
});

it('keeps at most 64 distinct observations and drops the oldest first', () => {
  const { root, signals } = workspace();
  const files = Array.from({ length: 65 }, (_, index) => `src/file-${String(index).padStart(2, '0')}.ts`);

  files.forEach((path, index) => signals.record(readPair(SESSION, `toolu_${index}`, join(root, path))));

  expect(pathsIn(signals.snapshot(SESSION))).toEqual(files.slice(1));
});

it('retains no command, output, source text or credential from what it observed', () => {
  const { root, signals } = workspace();
  const markers = ['MARKER_COMMAND_91', 'MARKER_OUTPUT_92', 'MARKER_SOURCE_93', 'sk-live-MARKER94', 'MARKER_WRITE_95', 'MARKER_EDIT_96'];
  signals.record(toolPair(SESSION, 'toolu_1', 'Read', { file_path: join(root, 'src/a.ts') }, `     1\tconst key = "${markers[3]}"; // ${markers[2]}`));
  signals.record(writePair(SESSION, 'toolu_2', join(root, 'src/b.ts'), `export const ${markers[4]} = 1;\n`));
  signals.record(toolPair(SESSION, 'toolu_3', 'Edit', { file_path: join(root, 'src/c.ts'), old_string: 'x', new_string: markers[5] }, 'ok'));
  signals.record(grepPair(SESSION, 'toolu_4', 'notice', `${root}/src/d.ts:1:${markers[1]} ${markers[3]}`));

  signals.record(bashPair(SESSION, 'toolu_5', `TOKEN=${markers[3]} ${markers[0]} vitest`,
    `${vitestFailure('tests/a.test.ts', 'expires', ['src/a.ts:3:1'])}\n${markers[1]} ${markers[2]}`, true));

  const retained = JSON.stringify(signals.snapshot(SESSION));
  expect(markers.filter(marker => retained.toLowerCase().includes(marker.toLowerCase()))).toEqual([]);
});

const FRESH_SOURCE = 'export function renewalWindowGate() {}\n';

it.each([
  ['Read', (filePath: string) => readPair(SESSION, 'toolu_1', filePath)],
  ['Write', (filePath: string) => writePair(SESSION, 'toolu_1', filePath, FRESH_SOURCE)],
] as const)('lets a successful %s admit an untracked file to the index for the next lookup', async (_tool, pair) => {
  const { root, write, index, signals } = await indexedWorkspace({ 'src/kept.ts': 'export const kept = 1;\n' });
  write('src/fresh.ts', FRESH_SOURCE);

  signals.record(pair(join(root, 'src/fresh.ts')));
  await index.flush();

  const result = await index.search('renewal window gate');
  expect(result.hits.map(hit => hit.path)).toEqual(['src/fresh.ts']);
});

it('keeps an untracked file out of the index when the Write failed', async () => {
  const { root, write, index, signals } = await indexedWorkspace({ 'src/kept.ts': 'export const kept = 1;\n' });
  write('src/fresh.ts', 'export function renewalWindowGate() {}\n');

  signals.record({ ...writePair(SESSION, 'toolu_1', join(root, 'src/fresh.ts')), isError: true });
  await index.flush();

  expect((await index.search('renewal window gate')).hits).toEqual([]);
});

it('serves the new bytes of an edited file on the first lookup after the Edit', async () => {
  const { root, write, index, signals } = await indexedWorkspace({ 'src/gate.ts': 'export function renewalWindowGate() { return 1; }\n' });
  const edited = 'export function renewalWindowGate() { return 2; }\n';
  write('src/gate.ts', edited);

  signals.record(editPair(SESSION, 'toolu_1', join(root, 'src/gate.ts')));
  await index.flush();

  const result = await index.search('renewal window gate');
  expect(result.hits.map(hit => ({ path: hit.path, sha256: hit.sha256 }))).toEqual([{ path: 'src/gate.ts', sha256: sha256(edited) }]);
});
