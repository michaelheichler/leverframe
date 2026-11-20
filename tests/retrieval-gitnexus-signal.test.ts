import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { GITNEXUS_META_MAX_BYTES, readGitNexusSignal } from '../src/retrieval/gitnexus-signal.js';
import { scratchDirectory, sha256, workspaceFixture } from './fixtures/retrieval-index.js';
import { gitNexusMeta, plantGitNexus } from './fixtures/retrieval-signals.js';

const SOURCES = { 'src/a.ts': 'export const noticeA = 1;\n', 'src/b.ts': 'export const noticeB = 2;\n' };

function graphWorkspace() {
  const fixture = workspaceFixture(SOURCES);
  const head = fixture.git('rev-parse', 'HEAD').toString().trim();
  const readEligible = (path: string) => readFile(join(fixture.root, path)).catch(() => null);
  const read = (overrides: { readEligible?: (path: string) => Promise<Buffer | null>; deadlineMs?: number } = {}) =>
    readGitNexusSignal({ root: fixture.root, head, paths: Object.keys(SOURCES), readEligible, ...overrides });
  return { ...fixture, head, read };
}

const hashes = (...files: (keyof typeof SOURCES)[]) => Object.fromEntries(files.map(path => [path, sha256(SOURCES[path])]));

it('confirms the candidate paths whose current bytes match a fresh index built at HEAD', async () => {
  const { root, head, read } = graphWorkspace();
  plantGitNexus(root, gitNexusMeta(root, head, hashes('src/a.ts', 'src/b.ts')));

  const signal = await read();

  expect(signal).toEqual({ status: 'fresh', confirmed: new Set(['src/a.ts', 'src/b.ts']) });
});

it('stops confirming a path edited after indexing and still confirms the clean ones', async () => {
  const { root, head, read, write } = graphWorkspace();
  plantGitNexus(root, gitNexusMeta(root, head, hashes('src/a.ts', 'src/b.ts')));
  write('src/b.ts', 'export const noticeB = 3;\n');

  const signal = await read();

  expect(signal).toEqual({ status: 'fresh', confirmed: new Set(['src/a.ts']) });
});

it.each([
  ['no index exists', 'missing', () => undefined],
  ['the index was built at another commit', 'stale',
    (root: string) => plantGitNexus(root, gitNexusMeta(root, 'f'.repeat(40), hashes('src/b.ts')))],
  ['the index belongs to another checkout', 'invalid',
    (root: string, head: string) => plantGitNexus(root, { ...gitNexusMeta(root, head, hashes('src/b.ts')), repoPath: '/elsewhere/checkout' })],
  ['the metadata is not JSON', 'invalid', (root: string) => plantGitNexus(root, '{"lastCommit": ')],
  ['the metadata has no file hashes', 'unsupported', (root: string, head: string) => {
    const { fileHashes: _omitted, ...rest } = gitNexusMeta(root, head, hashes('src/b.ts'));
    return plantGitNexus(root, rest);
  }],
  ['the metadata exceeds the size cap', 'invalid', (root: string, head: string) =>
    plantGitNexus(root, { ...gitNexusMeta(root, head, hashes('src/b.ts')), padding: 'x'.repeat(GITNEXUS_META_MAX_BYTES) })],
  ['the index directory is a symlink out of the workspace', 'invalid', (root: string, head: string) => {
    const outside = scratchDirectory('outside');
    plantGitNexus(outside, gitNexusMeta(root, head, hashes('src/b.ts')));
    symlinkSync(join(outside, '.gitnexus'), join(root, '.gitnexus'));
  }],
  ['the metadata file is a symlink', 'invalid', (root: string, head: string) => {
    const outside = scratchDirectory('outside');
    writeFileSync(join(outside, 'meta.json'), JSON.stringify(gitNexusMeta(root, head, hashes('src/b.ts'))));
    mkdirSync(join(root, '.gitnexus'));
    symlinkSync(join(outside, 'meta.json'), join(root, '.gitnexus', 'meta.json'));
  }],
])('reports %s as the %s status', async (_case, status, plant) => {
  const { root, head, read } = graphWorkspace();
  plant(root, head);

  const signal = await read();

  expect(signal).toEqual({ status });
});

it('reports a timeout within the deadline when the graph check is slow', async () => {
  const { root, head, read } = graphWorkspace();
  plantGitNexus(root, gitNexusMeta(root, head, hashes('src/b.ts')));
  const started = performance.now();

  const signal = await read({ readEligible: () => new Promise<Buffer | null>(() => undefined), deadlineMs: 50 });

  expect([signal, performance.now() - started < 1000]).toEqual([{ status: 'timeout' }, true]);
});

it('runs no workspace script, CLI or package runner while it reads the index', async () => {
  const { root, head, read } = graphWorkspace();
  const directory = plantGitNexus(root, gitNexusMeta(root, head, hashes('src/a.ts', 'src/b.ts')));
  const marker = join(scratchDirectory('outside'), 'executed');
  writeFileSync(join(directory, 'run.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'run.cjs');\n`);
  const shims = scratchDirectory('outside');
  ['gitnexus', 'npx', 'bunx', 'pnpm'].forEach(name =>
    writeFileSync(join(shims, name), `#!/bin/sh\necho ${name} >> '${marker}'\n`, { mode: 0o755 }));
  vi.stubEnv('PATH', `${shims}${delimiter}${process.env['PATH'] ?? ''}`);
  onTestFinished(() => { vi.unstubAllEnvs(); });

  const signal = await read();

  expect([signal.status, existsSync(marker)]).toEqual(['fresh', false]);
});

it('reads hostile metadata as data without polluting shared objects', async () => {
  const { root, head, read } = graphWorkspace();
  const meta = JSON.stringify(gitNexusMeta(root, head, hashes('src/a.ts')))
    .replace('"fileHashes":{', '"fileHashes":{"__proto__":{"polluted":"yes"},"constructor":"x",');
  plantGitNexus(root, meta);

  const signal = await read();

  expect([signal, ({} as Record<string, unknown>)['polluted']]).toEqual([{ status: 'fresh', confirmed: new Set(['src/a.ts']) }, undefined]);
});
