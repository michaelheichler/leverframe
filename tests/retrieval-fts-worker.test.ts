import { expect, it, onTestFinished, vi } from 'vitest';
import { makeIndexRecord, openIndexFts } from '../src/retrieval/index-fts.js';
import { scratchDirectory, sha256 } from './fixtures/retrieval-index.js';

const spawned = vi.hoisted(() => [] as { terminate(): Promise<number> }[]);
vi.mock('node:worker_threads', async importOriginal => {
  const actual = await importOriginal<typeof import('node:worker_threads')>();
  class RecordedWorker extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      super(...args);
      spawned.push(this);
    }
  }
  return { ...actual, default: { ...actual, Worker: RecordedWorker }, Worker: RecordedWorker };
});

const SOURCE = 'export function closeLedger() {}\n';
const record = makeIndexRecord('src/a.ts', sha256(SOURCE), SOURCE);

function settledWithin<T>(ms: number, work: Promise<T>): Promise<T | 'rejected' | 'hung'> {
  return Promise.race([
    work.then(value => value, () => 'rejected' as const),
    new Promise<'hung'>(resolve => setTimeout(() => resolve('hung'), ms)),
  ]);
}

async function opened(root: string) {
  const handle = await openIndexFts(root);
  onTestFinished(async () => {
    await settledWithin(1000, handle.close());
  });
  return handle;
}

async function crashSharedWorker() {
  await spawned.at(-1)!.terminate();
}

it('reopens a root within a second after its shared worker crashed, either failing or serving fresh', async () => {
  const root = scratchDirectory('workspaces');
  await opened(root);
  await crashSharedWorker();

  const outcome = await settledWithin(1000, opened(root).then(async handle => {
    await handle.replace(record);
    return (await handle.search('ledger')).map(hit => hit.path);
  }));

  expect([['src/a.ts'], 'rejected']).toContainEqual(outcome);
});

it('rejects a lookup on a handle whose shared worker crashed instead of waiting forever', async () => {
  const root = scratchDirectory('workspaces');
  const handle = await opened(root);
  await handle.replace(record);
  await crashSharedWorker();

  const outcome = await settledWithin(1000, handle.search('ledger'));

  expect(outcome).toBe('rejected');
});

it('settles an open that was waiting when the shared worker crashed', async () => {
  const root = scratchDirectory('workspaces');
  await opened(root);
  const waiting = settledWithin(1000, opened(root).then(() => 'opened' as const));
  await crashSharedWorker();

  const outcome = await waiting;

  expect(['opened', 'rejected']).toContain(outcome);
});
