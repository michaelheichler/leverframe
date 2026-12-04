import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgyContextSize } from '../src/antigravity-cli/context-size.js';

const quietMs = 500;

function usageUpdate(size: unknown, sessionUpdate = 'usage_update') {
  return { sessionId: 'session-a', update: { sessionUpdate, used: 12, size } };
}

function watch(settled: Promise<number | undefined>) {
  const seen: { size?: number | 'pending' } = { size: 'pending' };
  void settled.then(size => { seen.size = size; });
  return seen;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('settled agy context size', () => {
  // Principle: Feed input, check the return value.
  it('is the latest reported size once agy stays quiet', async () => {
    const reports = new AgyContextSize(quietMs);
    reports.accept('session/update', usageUpdate(1_000_000));
    reports.accept('session/update', usageUpdate(1_048_576));

    const settled = reports.settle();
    await vi.advanceTimersByTimeAsync(quietMs);

    expect(await settled).toBe(1_048_576);
  });

  // Principle: Feed input, check the return value.
  it('stays the last reported size for a later wait without a new report', async () => {
    const reports = new AgyContextSize(quietMs);
    reports.accept('session/update', usageUpdate(1_000_000));
    const first = reports.settle();
    await vi.advanceTimersByTimeAsync(quietMs);
    await first;

    const second = reports.settle();
    await vi.advanceTimersByTimeAsync(quietMs);

    expect(await second).toBe(1_000_000);
  });

  // Principle: Feed input, check the return value.
  it('is undefined when agy never reported a size', async () => {
    const reports = new AgyContextSize(quietMs);

    const settled = reports.settle();
    await vi.advanceTimersByTimeAsync(quietMs);

    expect(await settled).toBeUndefined();
  });
});

describe('agy context size report during the wait', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each([
    { moment: 'at the original deadline', afterReport: 100, size: 'pending' },
    { moment: 'just before the restarted deadline', afterReport: quietMs - 1, size: 'pending' },
    { moment: 'at the restarted deadline', afterReport: quietMs, size: 1_048_576 },
  ])('restarts the quiet period, so the wait is $size $moment', async ({ afterReport, size }) => {
    const reports = new AgyContextSize(quietMs);
    const seen = watch(reports.settle());
    await vi.advanceTimersByTimeAsync(quietMs - 100);
    reports.accept('session/update', usageUpdate(1_048_576));

    await vi.advanceTimersByTimeAsync(afterReport);

    expect(seen.size).toBe(size);
  });
});

describe('agy notifications that carry no context size', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each([
    { report: 'a zero size', method: 'session/update', params: usageUpdate(0) },
    { report: 'a negative size', method: 'session/update', params: usageUpdate(-1) },
    { report: 'a fractional size', method: 'session/update', params: usageUpdate(1.5) },
    { report: 'a size given as text', method: 'session/update', params: usageUpdate('1000') },
    { report: 'a size beyond safe integers', method: 'session/update', params: usageUpdate(2 ** 53) },
    { report: 'another update type', method: 'session/update', params: usageUpdate(2000, 'agent_message_chunk') },
    { report: 'another notification', method: 'session/request_permission', params: usageUpdate(2000) },
    { report: 'params without an update', method: 'session/update', params: null },
  ])('leave the earlier size in place after $report', async ({ method, params }) => {
    const reports = new AgyContextSize(quietMs);
    reports.accept('session/update', usageUpdate(1_000_000));
    reports.accept(method, params);

    const settled = reports.settle();
    await vi.advanceTimersByTimeAsync(quietMs);

    expect(await settled).toBe(1_000_000);
  });
});

function watchOutcome(settled: Promise<number | undefined>) {
  const seen: { outcome: 'pending' | { size: number | undefined } | { error: unknown } } = { outcome: 'pending' };
  settled.then(size => { seen.outcome = { size }; }, (error: unknown) => { seen.outcome = { error }; });
  return seen;
}

describe('cancelled agy context size wait', () => {
  // Principle: Feed input, check the return value.
  it('rejects a pending wait with the cancel reason', async () => {
    const reports = new AgyContextSize(quietMs);
    const reason = new Error('discovery deadline');
    const seen = watchOutcome(reports.settle());

    reports.cancel(reason);
    await vi.advanceTimersByTimeAsync(0);

    expect(seen.outcome).toEqual({ error: reason });
  });

  // Principle: Act, then check the state of the system under test or its collaborators through the public API.
  it('leaves no quiet period timer running after a cancel, even when agy reports a size later', async () => {
    const reports = new AgyContextSize(quietMs);
    watchOutcome(reports.settle());
    reports.cancel(new Error('discovery deadline'));

    reports.accept('session/update', usageUpdate(1_048_576));
    await vi.advanceTimersByTimeAsync(quietMs * 2);

    expect(vi.getTimerCount()).toBe(0);
  });

  // Principle: Feed input, check the return value.
  it('accepts a late size report after a cancel without throwing', () => {
    const reports = new AgyContextSize(quietMs);
    watchOutcome(reports.settle());
    reports.cancel(new Error('discovery deadline'));

    const lateReport = () => reports.accept('session/update', usageUpdate(1_048_576));

    expect(lateReport).not.toThrow();
  });

  // Principle: Feed input, check the return value.
  it('rejects a wait that starts after a cancel with the same reason before any time passes', async () => {
    const reports = new AgyContextSize(quietMs);
    const reason = new Error('discovery deadline');
    reports.cancel(reason);

    const seen = watchOutcome(reports.settle());
    await vi.advanceTimersByTimeAsync(0);

    expect(seen.outcome).toEqual({ error: reason });
  });
});
