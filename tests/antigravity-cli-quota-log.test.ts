import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeInferenceResponseErrorLog } from '../src/trace-log.js';

describe('upstream error retry time in the request log', () => {
  afterEach(() => { vi.useRealTimers(); });

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { delay: 'a retry delay', retryAfterMs: 5000, fields: { retryAfterMs: 5000, resetAt: '2026-12-03T10:00:05.000Z' } },
    { delay: 'no retry delay', retryAfterMs: undefined, fields: {} },
  ])('logs the reset time for $delay', ({ retryAfterMs, fields }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T10:00:00.000Z') });
    const dir = mkdtempSync(join(tmpdir(), 'leverframe-inference-retry-'));
    const path = join(dir, 'requests.jsonl');

    writeInferenceResponseErrorLog(path, { modelId: 'neon', provider: 'antigravity-cli', route: 'translated', statusCode: 429, retryAfterMs });

    const entry = JSON.parse(readFileSync(path, 'utf8').trim());
    rmSync(dir, { recursive: true, force: true });
    expect({ retryAfterMs: entry.retryAfterMs, resetAt: entry.resetAt }).toEqual(fields);
  });
});
