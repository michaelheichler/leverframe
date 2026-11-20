import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createTurnSignals, type TurnSignals } from '../src/retrieval/turn-signals.js';
import { scratchDirectory } from './fixtures/retrieval-index.js';
import { grepPair, readPair, toolPair } from './fixtures/retrieval-signals.js';

const SESSION = 'session-a';

function workspace() {
  const root = scratchDirectory('workspaces');
  return { root, signals: createTurnSignals({ root }) };
}

const pathsOf = (signals: TurnSignals, session = SESSION) => signals.snapshot(session).paths.map(entry => entry.path).sort();

it('reads the paths of a Grep that left output_mode at its files-with-matches default', () => {
  const { root, signals } = workspace();

  signals.record(toolPair(SESSION, 'toolu_1', 'Grep', { pattern: 'notice' }, `Found 2 files\n${root}/src/a.ts\n${root}/src/b.ts`));

  expect(pathsOf(signals)).toEqual(['src/a.ts', 'src/b.ts']);
});

// Principle: Prefer output based tests.
it.each([
  ['a GitHub token', 'ghp_R4nd0mT0k3nV4lu3ABCDEF12345'],
  ['a GitHub classic token with a 20 character body', 'ghp_R4nd0mT0k3nV4lu3ABCD'],
  ['a GitHub OAuth token', 'gho_R4nd0mT0k3nV4lu3ABCD'],
  ['a GitHub fine-grained token', 'github_pat_R4nd0mT0k3nV4lu3ABCD'],
  ['an npm token', 'npm_R4nd0mT0k3nV4lu3ABCD'],
  ['a GitLab token', ['glpat', 'R4nd0mT0k3nV4lu3ABCD'].join('-')],
  ['an OpenAI key', 'sk-R4nd0mT0k3nV4lu3ABCD'],
  ['an Anthropic key', 'sk-ant-R4nd0mT0k3nV4lu3ABCD'],
  ['a Stripe restricted key', 'rk_live_R4nd0mT0k3nV4lu3ABCD'],
  ['a Stripe secret key', 'sk_live_51HxQ2bL8kZpR3vT9mNw'],
  ['a Slack bot token', 'xoxb-1234567890'],
  ['a Slack user token', 'xoxp-1234567890'],
  ['an AWS access key id', 'AKIAIOSFODNN7EXAMPLE'],
  ['a Google API key', 'AIzaSyR4nd0mT0k3nV4lu3ABCDEFGH1234'],
  ['a JSON web token', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJlX3ZhbHVl'],
  ['a 32 character random mix of letters and digits', 'q7Rz2Lm9Xk4Vb8Nc1Tw6Py3Hd5Gs0Fju'],
  ['a 32 character hex digest', 'deadbeefcafebabefeedface00112233'],
])('drops %s from the Grep pattern terms and keeps the ordinary words', (_case, secret) => {
  const { signals } = workspace();

  signals.record(grepPair(SESSION, 'toolu_1', `noticeWindow|${secret}`, ''));

  expect(signals.snapshot(SESSION).terms).toEqual(['noticewindow']);
});

it.each([
  ['snake case', 'refresh_expired_notice_window', 'refresh_expired_notice_window'],
  ['camel case', 'refreshExpiredNoticeWindow', 'refreshexpirednoticewindow'],
])('keeps a long %s identifier from a Grep pattern', (_case, identifier, term) => {
  const { signals } = workspace();

  signals.record(grepPair(SESSION, 'toolu_1', identifier, ''));

  expect(signals.snapshot(SESSION).terms).toEqual([term]);
});

it.each([
  ['npm_config_cache', 'npm_config_cache'],
  ['hf_hub_download', 'hf_hub_download'],
  ['sk_buff', 'sk_buff'],
  ['asiaPacificRegion', 'asiapacificregion'],
  ['int64ToFloat32Converter', 'int64tofloat32converter'],
  ['sha256HexDigestForV2', 'sha256hexdigestforv2'],
  ['NPM_CONFIG_REGISTRY_MIRROR_URL', 'npm_config_registry_mirror_url'],
])('keeps the identifier %s from a Grep pattern', (identifier, term) => {
  const { signals } = workspace();

  signals.record(grepPair(SESSION, 'toolu_1', identifier, ''));

  expect(signals.snapshot(SESSION).terms).toEqual([term]);
});

it.each([
  ['a GitHub prefix with a 19 character body', 'ghp_R4nd0mT0k3nV4lu3ABC', ['ghp_r4nd0mt0k3nv4lu3abc']],
  ['a Slack prefix with a 9 character body', 'xoxb-123456789', ['xoxb']],
  ['an AWS prefix with 15 characters after it', 'AKIAIOSFODNN7EXAMPL', ['akiaiosfodnn7exampl']],
  ['a Google prefix with a 29 character body', 'AIzaSyR4nd0mT0k3nV4lu3ABCDEFGH123', ['aizasyr4nd0mt0k3nv4lu3abcdefgh123']],
  ['a 31 character hex run', 'deadbeefcafebabefeedface0011223', ['deadbeefcafebabefeedface0011223']],
])('keeps %s, which is too short to be a token', (_case, word, terms) => {
  const { signals } = workspace();

  signals.record(grepPair(SESSION, 'toolu_1', word, ''));

  expect(signals.snapshot(SESSION).terms).toEqual(terms);
});

it('keeps 64 sessions and forgets the least recently used one first', () => {
  const { root, signals } = workspace();
  const read = (session: string, id: string, path: string) => signals.record(readPair(session, id, join(root, path)));
  Array.from({ length: 64 }, (_, index) => read(`session-${index}`, 'toolu_1', 'src/a.ts'));
  read('session-0', 'toolu_2', 'src/b.ts');

  read('session-64', 'toolu_1', 'src/a.ts');

  expect(['session-0', 'session-1', 'session-2', 'session-64'].map(session => pathsOf(signals, session)))
    .toEqual([['src/a.ts', 'src/b.ts'], [], ['src/a.ts'], ['src/a.ts']]);
});

it('still ignores a replay of the latest tool-use id after thousands of earlier ones', () => {
  const { root, signals } = workspace();
  const reference = createTurnSignals({ root });
  const latest = readPair(SESSION, 'toolu_latest', join(root, 'src/a.ts'));
  Array.from({ length: 10_000 }, (_, index) => signals.record(grepPair(SESSION, `toolu_${index}`, '', '')));
  [signals, reference].forEach(learner => { learner.record(latest); learner.beginTurn(SESSION); });

  signals.record(latest);

  expect(signals.snapshot(SESSION)).toEqual(reference.snapshot(SESSION));
});
