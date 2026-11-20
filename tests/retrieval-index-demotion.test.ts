import { expect, it, onTestFinished, vi } from 'vitest';
import { createWorkspaceIndex } from '../src/retrieval/workspace-index.js';
import { fakeKeyring, workspaceFixture } from './fixtures/retrieval-index.js';

vi.setConfig({ testTimeout: 30_000 });

const filler = (count: number) => Array.from({ length: count }, (_, line) => `const value${line} = ${line};`).join('\n');
const DEFINITION = 'export function closeLedger(ledger: Ledger) {\n' + filler(20) + '\n}\n';
const USAGE = 'closeLedger(ledger);\n';
const QUERY = 'close ledger';

function unrelated(count: number): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, rank) => [`src/other-${rank}.ts`, `export const unrelated${rank} = 0;\n`]));
}

async function firstHit(files: Record<string, string>, query: string): Promise<string | undefined> {
  const { root } = workspaceFixture({ ...unrelated(30), 'src/ledger.ts': DEFINITION, ...files });
  const index = await createWorkspaceIndex({ root, readPermission: () => 'allow', keyringOperation: fakeKeyring() });
  onTestFinished(() => index.close());
  index.start();
  await index.flush();
  return (await index.shortlist(query)).hits[0]?.path;
}

it('ranks a short usage outside tests and docs above the longer definition on lexical score alone', async () => {
  expect(await firstHit({ 'lib/ledger.ts': USAGE }, QUERY)).toBe('lib/ledger.ts');
});

it.each([
  'tests/ledger.ts', 'test/ledger.ts', '__tests__/ledger.ts', 'spec/ledger.ts',
  'docs/ledger.md', 'doc/ledger.md', 'src/ledger.test.ts', 'src/ledger.spec.ts',
])('ranks the source definition above the same usage in %s', async path => {
  expect(await firstHit({ [path]: USAGE }, QUERY)).toBe('src/ledger.ts');
});

it.each([
  ['src/ledger.spec.ts', 'close ledger test'],
  ['src/ledger.spec.ts', 'close ledger tests'],
  ['src/ledger.spec.ts', 'close ledger TESTS'],
  ['tests/ledger.ts', 'close ledger spec'],
  ['spec/ledger.ts', 'close ledger doc'],
  ['spec/ledger.ts', 'close ledger docs'],
  ['docs/ledger.md', 'close ledger readme'],
  ['docs/ledger.md', 'close ledger Changelog'],
])('ranks the usage in %s first when the query is %j', async (path, query) => {
  expect(await firstHit({ [path]: USAGE }, query)).toBe(path);
});

it.each(['close latest ledger', 'close ledger docstring'])(
  'still demotes a test file when the query %j holds a mention word only inside a longer word', async query => {
  expect(await firstHit({ 'tests/ledger.ts': USAGE }, query)).toBe('src/ledger.ts');
});

it('demotes test files before the 64 row lookup limit so a weaker source definition still makes the shortlist', async () => {
  const usages = Object.fromEntries(Array.from({ length: 70 }, (_, rank) => [`tests/ledger-${String(rank).padStart(2, '0')}.ts`, USAGE]));
  const { root } = workspaceFixture({ ...unrelated(160), 'src/ledger.ts': DEFINITION, ...usages });
  const index = await createWorkspaceIndex({ root, readPermission: () => 'allow', keyringOperation: fakeKeyring() });
  onTestFinished(() => index.close());
  index.start();
  await index.flush();

  const { hits } = await index.shortlist(QUERY);

  expect(hits[0]?.path).toBe('src/ledger.ts');
});
