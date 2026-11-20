import { expect, it, onTestFinished, vi } from 'vitest';
import { createWorkspaceIndex, type WorkspaceIndex } from '../src/retrieval/workspace-index.js';
import { fakeKeyring, sha256, workspaceFixture } from './fixtures/retrieval-index.js';

vi.setConfig({ testTimeout: 30_000 });

const ftsWorkers = vi.hoisted(() => [] as { terminate(): Promise<number> }[]);
vi.mock('node:worker_threads', async importOriginal => {
  const actual = await importOriginal<typeof import('node:worker_threads')>();
  class RecordedWorker extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      super(...args);
      if (String(args[0]).startsWith('data:')) ftsWorkers.push(this);
    }
  }
  return { ...actual, default: { ...actual, Worker: RecordedWorker }, Worker: RecordedWorker };
});

const SOURCE = 'export function closeLedger() {}\n';
const WARM = { status: 'warm', hits: [{ path: 'src/a.ts', startLine: 1, endLine: 1, sha256: sha256(SOURCE), text: SOURCE.trimEnd() }] };

async function indexed(root: string): Promise<WorkspaceIndex> {
  const index = await createWorkspaceIndex({ root, readPermission: () => 'allow', keyringOperation: fakeKeyring() });
  onTestFinished(() => index.close());
  index.start();
  await index.flush();
  return index;
}

async function servedPair() {
  const { root } = workspaceFixture({ 'src/a.ts': SOURCE });
  const first = await indexed(root);
  const second = await indexed(root);
  await Promise.all([first.search('ledger'), second.search('ledger')]);
  return { root, first, second };
}

async function crashSharedWorker() {
  await ftsWorkers.at(-1)!.terminate();
}

it('reports no handle on the root as ready once the shared FTS worker stopped', async () => {
  const { first, second } = await servedPair();

  await crashSharedWorker();

  expect([first.state(), second.state()].filter(state => state === 'ready')).toEqual([]);
});

it.each(['first', 'second'] as const)('serves warm hits again on the %s handle after the shared FTS worker stopped', async which => {
  const handles = await servedPair();
  await crashSharedWorker();

  await vi.waitFor(async () => expect(await handles[which].search('ledger')).toEqual(WARM), { timeout: 5_000, interval: 50 });
});

it('serves warm hits to a handle opened after the shared FTS worker stopped', async () => {
  const { root } = await servedPair();
  await crashSharedWorker();
  const fresh = await createWorkspaceIndex({ root, readPermission: () => 'allow', keyringOperation: fakeKeyring() });
  onTestFinished(() => fresh.close());
  fresh.start();

  await vi.waitFor(async () => expect(await fresh.search('ledger')).toEqual(WARM), { timeout: 5_000, interval: 50 });
});
