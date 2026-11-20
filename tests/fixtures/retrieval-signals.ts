import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RankCandidate } from '../../src/retrieval/rank-locations.js';
import type { ToolPair } from '../../src/retrieval/turn-signals.js';
import { sha256 } from './retrieval-index.js';

export function candidate(
  path: string,
  lexical: number,
  options: { startLine?: number; endLine?: number; text?: string } = {},
): RankCandidate {
  const startLine = options.startLine ?? 1;
  const endLine = options.endLine ?? startLine + 39;
  const text = options.text ?? `export const marker = ${JSON.stringify(path)};`;
  return { path, startLine, endLine, sha256: sha256(text), text, lexical };
}

export const spans = (ranked: readonly RankCandidate[]) => ranked.map(hit => `${hit.path}:${hit.startLine}`);
export const paths = (ranked: readonly { path: string }[]) => ranked.map(hit => hit.path);

export function toolPair(
  sessionId: string, toolUseId: string, name: string, input: Record<string, unknown>, output = '', isError = false,
): ToolPair {
  return { sessionId, toolUseId, name, input, output, isError };
}

export function readPair(sessionId: string, toolUseId: string, filePath: string, range?: { offset: number; limit: number }) {
  const input = range ? { file_path: filePath, ...range } : { file_path: filePath };
  return toolPair(sessionId, toolUseId, 'Read', input, '     1\texport const source = 1;');
}

export function editPair(sessionId: string, toolUseId: string, filePath: string) {
  return toolPair(sessionId, toolUseId, 'Edit', { file_path: filePath, old_string: 'before', new_string: 'after' },
    'The file has been updated.');
}

export function writePair(sessionId: string, toolUseId: string, filePath: string, content = 'export const written = 1;\n') {
  return toolPair(sessionId, toolUseId, 'Write', { file_path: filePath, content }, 'File created successfully.');
}

export function grepPair(sessionId: string, toolUseId: string, pattern: string, output: string) {
  return toolPair(sessionId, toolUseId, 'Grep', { pattern, output_mode: 'content' }, output);
}

export function bashPair(sessionId: string, toolUseId: string, command: string, output: string, isError: boolean) {
  return toolPair(sessionId, toolUseId, 'Bash', { command }, output, isError);
}

export function vitestFailure(testFile: string, title: string, frames: readonly string[]): string {
  return [
    ` FAIL  ${testFile} > ${title}`,
    'AssertionError: expected 300 to be 120',
    ...frames.map(frame => ` ❯ ${frame}`),
    '',
    ' Test Files  1 failed (1)',
  ].join('\n');
}

export function gitNexusMeta(root: string, lastCommit: string, fileHashes: Record<string, string>) {
  return {
    repoPath: root,
    storagePath: join(root, '.gitnexus'),
    lastCommit,
    indexedAt: '2026-11-20T00:51:39.695Z',
    contentRetention: 'full',
    stats: { files: Object.keys(fileHashes).length, nodes: 12, edges: 30 },
    capabilities: { graph: { provider: 'ladybugdb', status: 'available' } },
    indexCoverage: { maxFileSizeBytes: 524288, dirtyPaths: [] },
    fileHashes,
  };
}

export function plantGitNexus(root: string, meta: string | Record<string, unknown>): string {
  const directory = join(root, '.gitnexus');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'meta.json'), typeof meta === 'string' ? meta : JSON.stringify(meta, null, 2));
  return directory;
}
