import { lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathParts, readFileBytes, workspaceGit } from './workspace-files.js';

const excluded = new Set(['node_modules', 'vendor', 'dist', 'build', 'coverage']);
export function indexPath(path: string): boolean {
  const parts = pathParts(path);
  return !!parts && !parts.some(part => excluded.has(part)) && !/\.min\.(?:js|css)$/i.test(path);
}

async function hasGitAncestor(root: string): Promise<boolean> {
  for (let dir = root;; dir = dirname(dir)) {
    try { await lstat(join(dir, '.git')); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return true; }
    if (dir === dirname(dir)) return false;
  }
}

export async function openAdmission(root: string) {
  const directory = await realpath(root);
  const git = workspaceGit(directory, 10_000);
  const repository = await hasGitAncestor(directory);
  async function ignored(path: string) {
    try { await git('check-ignore', '--no-index', '-q', '--', path); return true; }
    catch (error) { return (error as { code?: number }).code !== 1; }
  }
  return {
    async inventory() {
      if (!repository) return [];
      const list = async (...args: string[]) => {
        const output = await git('--literal-pathspecs', 'ls-files', '--cached', '-z', ...args);
        return output.split('\0').filter(indexPath);
      };
      const [all, skip] = await Promise.all([list(), list('--ignored', '--exclude-standard')]);
      const blocked = new Set(skip);
      return [...new Set(all)].filter(path => !blocked.has(path));
    },
    async current(path: string, observed: boolean) {
      if (!indexPath(path)) return false;
      if (!repository) return observed && !await hasGitAncestor(directory);
      if (await ignored(path)) return false;
      if (observed) return true;
      const tracked = await git('--literal-pathspecs', 'ls-files', '--cached', '-z', '--', path);
      return tracked.split('\0').includes(path);
    },
    read: (path: string) => readFileBytes(directory, path),
  };
}
