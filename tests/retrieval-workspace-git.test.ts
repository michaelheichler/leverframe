import { beforeEach, expect, it, vi } from 'vitest';
import { openWorkspace, workspaceGit } from '../src/retrieval/workspace-files.js';
import { scratchDirectory } from './fixtures/retrieval-index.js';

const gitRuns = vi.hoisted(() => [] as { file: string; args: string[]; cwd: string; timeout: number | undefined }[]);
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const execFile = (file: string, args: string[], options: { cwd: string; timeout?: number },
    done: (error: null, result: { stdout: string; stderr: string }) => void) => {
    gitRuns.push({ file, args, cwd: options.cwd, timeout: options.timeout });
    done(null, { stdout: args.includes('rev-parse') ? options.cwd + '\n' : 'src/a.ts\0', stderr: '' });
  };
  return { ...actual, default: { ...actual, execFile }, execFile };
});

beforeEach(() => { gitRuns.length = 0; });

it('gives a git command a 10 second timeout when the caller names none', async () => {
  const directory = scratchDirectory('workspaces');

  await workspaceGit(directory)('status', '--porcelain');

  expect(gitRuns).toEqual([
    { file: 'git', args: ['-c', 'core.fsmonitor=false', 'status', '--porcelain'], cwd: directory, timeout: 10_000 },
  ]);
});

it('keeps the timeout a caller names for its git commands', async () => {
  const directory = scratchDirectory('workspaces');

  await workspaceGit(directory, 2_500)('status');

  expect(gitRuns).toEqual([{ file: 'git', args: ['-c', 'core.fsmonitor=false', 'status'], cwd: directory, timeout: 2_500 }]);
});

it('runs every git command of the exact workspace reader with the 10 second timeout', async () => {
  const directory = scratchDirectory('workspaces');
  const workspace = await openWorkspace(directory);

  await workspace.list();

  expect(gitRuns.map(run => [run.args.slice(2), run.cwd, run.timeout])).toEqual([
    [['rev-parse', '--show-toplevel'], directory, 10_000],
    [['ls-files', '--cached', '-z'], directory, 10_000],
  ]);
});
