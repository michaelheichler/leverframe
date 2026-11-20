import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, truncateSync, utimesSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { expect, onTestFinished, vi } from 'vitest';
import type { KeyringOperation, KeyringResult } from '../../src/keyring-operations.js';

export type FixtureKeyring = (operation: KeyringOperation) => Promise<KeyringResult>;

export function fakeKeyring(): FixtureKeyring {
  const entries = new Map<string, string>();
  return async operation => {
    const id = `${operation.service}\0${operation.account}`;
    if (operation.operation === 'write') {
      entries.set(id, operation.value);
      return { ok: true, value: null };
    }
    if (operation.operation === 'delete') {
      entries.delete(id);
      return { ok: true, value: null, deleted: true };
    }
    return { ok: true, value: entries.get(id) ?? null };
  };
}

export const keyringOutage: FixtureKeyring = async () => ({ ok: false, error: 'fixture keyring is unavailable' });

export function isolatedHome(): { home: string; appHome: string; retrievalHome: string } {
  const home = homedir();
  expect(home).toBe(process.env['HOME']);
  expect(basename(home)).toMatch(/^leverframe-vitest-/);
  expect(process.env['LEVERFRAME_HOME']).toBe(join(home, 'leverframe'));
  const appHome = join(home, 'leverframe');
  return { home, appHome, retrievalHome: join(appHome, 'retrieval') };
}

export function isInside(parent: string, path: string): boolean {
  const remainder = relative(parent, path);
  return remainder !== '' && remainder !== '..' && !remainder.startsWith(`..${sep}`) && !isAbsolute(remainder);
}

export function scratchDirectory(group: 'workspaces' | 'outside'): string {
  const { home } = isolatedHome();
  const parent = join(home, group);
  mkdirSync(parent, { recursive: true });
  const directory = realpathSync(mkdtempSync(join(parent, 'fixture-')));
  expect(isInside(realpathSync(home), directory)).toBe(true);
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

export function workspaceFixture(files: Record<string, string | Buffer>, options: { git?: boolean } = {}) {
  const root = scratchDirectory('workspaces');
  const target = (path: string) => {
    const resolved = join(root, path);
    expect(isInside(root, resolved)).toBe(true);
    return resolved;
  };
  const write = (path: string, contents: string | Buffer) => {
    const resolved = target(path);
    mkdirSync(dirname(resolved), { recursive: true });
    writeFileSync(resolved, contents);
  };
  const remove = (path: string) => rmSync(target(path), { recursive: true, force: true });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd: root, stdio: 'pipe' });
  for (const [path, contents] of Object.entries(files)) write(path, contents);
  if (options.git !== false) {
    git('init', '--quiet');
    git('add', '--all');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--allow-empty', '-m', 'Fixture');
  }
  return { root, target, write, remove, git };
}

export function regularFilesUnder(directory: string, skip: readonly string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return [];
  }
  return entries.flatMap(name => {
    const path = join(directory, name);
    if (skip.includes(path)) return [];
    const info = lstatSync(path);
    if (info.isDirectory()) return regularFilesUnder(path, skip);
    return info.isFile() ? [path] : [];
  });
}

export function markersFoundIn(paths: readonly string[], markers: readonly string[]): string[] {
  return markers.filter(marker => paths.some(path => readFileSync(path).includes(marker)));
}

export function sha256(contents: string | Buffer): string {
  return createHash('sha256').update(contents).digest('hex');
}

export function flipByte(path: string, position: 'first' | 'middle' | 'last'): void {
  const bytes = readFileSync(path);
  const index = { first: 0, middle: bytes.length >> 1, last: bytes.length - 1 }[position];
  bytes[index] ^= 1;
  writeFileSync(path, bytes);
}

const shellQuoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export function recordGitCalls(): () => string[] {
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const directory = scratchDirectory('outside');
  const log = join(directory, 'git-calls.log');
  writeFileSync(log, '');
  writeFileSync(join(directory, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${shellQuoted(log)}\nexec ${shellQuoted(realGit)} "$@"\n`, { mode: 0o755 });
  vi.stubEnv('PATH', `${directory}${delimiter}${process.env['PATH'] ?? ''}`);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  return () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
}

export function foreignSnapshot(ageMs: number, bytes = 4 * 1024 ** 3): string {
  const { retrievalHome } = isolatedHome();
  const directory = join(retrievalHome, sha256(randomUUID()));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'snapshot');
  writeFileSync(path, '', { mode: 0o600 });
  truncateSync(path, bytes);
  const savedAt = (Date.now() - ageMs) / 1000;
  utimesSync(path, savedAt, savedAt);
  return path;
}
