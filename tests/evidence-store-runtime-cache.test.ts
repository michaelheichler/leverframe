import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { openEvidenceStore } from '../src/context/evidence-runtime.js';

const { readOrCreateWorkspaceDigestKey } = vi.hoisted(() => ({ readOrCreateWorkspaceDigestKey: vi.fn() }));
vi.mock('../src/context/workspace-digest-key.js', () => ({ readOrCreateWorkspaceDigestKey }));

let fixtureHome: string;
beforeEach(() => {
  fixtureHome = mkdtempSync(join(process.env['HOME']!, 'evidence-runtime-'));
  vi.stubEnv('LEVERFRAME_HOME', fixtureHome);
  vi.stubEnv('LEVERFRAME_EVIDENCE_MAX_BYTES', undefined);
  readOrCreateWorkspaceDigestKey.mockResolvedValue(`v1_${'07'.repeat(32)}`);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  rmSync(fixtureHome, { recursive: true, force: true });
});

// Principle: Mock only at the edge.
it('reuses one derived evidence store across concurrent requests to the same application home', async () => {
  const [first, second] = await Promise.all([openEvidenceStore(), openEvidenceStore()]);

  expect(first).toBe(second);
  expect(readOrCreateWorkspaceDigestKey.mock.calls).toEqual([[]]);
});

function openForHome(home: string) {
  vi.stubEnv('LEVERFRAME_HOME', home);
  return openEvidenceStore();
}

// Principle: Mock only at the edge.
it('separates derived evidence stores across application homes', async () => {
  const firstHome = join(fixtureHome, 'first');
  const secondHome = join(fixtureHome, 'second');
  mkdirSync(firstHome);
  mkdirSync(secondHome);

  const [first, second] = await Promise.all([openForHome(firstHome), openForHome(secondHome)]);

  expect(first).not.toBe(second);
  expect(readOrCreateWorkspaceDigestKey.mock.calls).toEqual([[], []]);
});

function openForCapacity(capacity: string) {
  vi.stubEnv('LEVERFRAME_EVIDENCE_MAX_BYTES', capacity);
  return openEvidenceStore();
}

// Principle: Mock only at the edge.
it('keeps evidence capacity changes out of a previous store cache entry', async () => {
  const [first, second] = await Promise.all([openForCapacity('10000'), openForCapacity('20000')]);

  expect(first).not.toBe(second);
  expect(readOrCreateWorkspaceDigestKey.mock.calls).toEqual([[], []]);
});

function distinctHomes(root: string) {
  return Array.from({ length: 9 }, (_, index) => {
    const home = join(root, `workspace-${index}`);
    mkdirSync(home);
    return home;
  });
}

// Principle: Mock only at the edge.
it('evicts the oldest derived store after more than eight application homes', async () => {
  const homes = distinctHomes(fixtureHome);

  const initial = await Promise.all(homes.map(openForHome));
  const reopened = await openForHome(homes[0]!);

  expect(reopened).not.toBe(initial[0]);
  expect(readOrCreateWorkspaceDigestKey.mock.calls).toHaveLength(10);
  expect(readOrCreateWorkspaceDigestKey.mock.calls.flat()).toEqual([]);
});

// Principle: Mock only at the edge.
it('retries key acquisition after a failed evidence store initialization', async () => {
  readOrCreateWorkspaceDigestKey.mockRejectedValueOnce(new Error('Fixture key unavailable'));

  const failed = await Promise.allSettled([openEvidenceStore()]);
  const recovered = await openEvidenceStore();

  expect(failed[0]).toMatchObject({ status: 'rejected' });
  const reference = await recovered.put('fixture-session', 'Recovered fixture content');
  expect(await recovered.get('fixture-session', reference)).toBe('Recovered fixture content');
  expect(readOrCreateWorkspaceDigestKey.mock.calls).toEqual([[], []]);
});

// Principle: Mock only at the edge.
it.each(['0', '-1', 'not-a-number'])('rejects invalid evidence capacity %s before key access', async capacity => {
  vi.stubEnv('LEVERFRAME_EVIDENCE_MAX_BYTES', capacity);

  await expect(openEvidenceStore()).rejects.toThrow();

  expect(readOrCreateWorkspaceDigestKey.mock.calls).toEqual([]);
});
