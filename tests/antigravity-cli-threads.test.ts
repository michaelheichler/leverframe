import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgyThreads, type AgyTurnRequest } from '../src/antigravity-cli/threads.js';
import { fakeAgyProcess } from './fixtures/antigravity-cli-fake.js';

function request(overrides: Partial<AgyTurnRequest> = {}): AgyTurnRequest {
  return {
    cwd: '/work', instructions: '', modelId: 'model-a', onUpdate: () => {},
    plan: known => ({
      blocks: [{ type: 'text', text: `after ${known.length} inputs` }],
      historyHashes: [...known, `input-${known.length}`], startsNewSession: known.length === 0,
    }),
    ...overrides,
  };
}

const promptAfter = (inputs: number, sessionId: string) => ({ sessionId, prompt: [{ type: 'text', text: `after ${inputs} inputs` }] });

describe('agy session of one thread', () => {
  // Principle: Mock only at the edge.
  it('serves the next turn from the same session', async () => {
    const agy = fakeAgyProcess();
    const threads = new AgyThreads(agy.start);

    await threads.run('thread', request());
    await threads.run('thread', request());

    expect(agy.events.filter(item => item.event !== 'call')).toEqual([{ event: 'start', cwd: '/work' }]);
    expect(agy.paramsOf('session/new')).toEqual([{ cwd: '/work', mcpServers: [] }]);
    expect(agy.paramsOf('session/prompt')).toEqual([promptAfter(0, 'session-1'), promptAfter(1, 'session-1')]);
  });

  // Principle: Mock only at the edge.
  it('selects model and effort only when they change', async () => {
    const agy = fakeAgyProcess();
    const threads = new AgyThreads(agy.start);

    await threads.run('thread', request({ effort: 'low' }));
    await threads.run('thread', request({ effort: 'low' }));
    await threads.run('thread', request({ effort: 'high' }));
    await threads.run('thread', request({ modelId: 'model-b', effort: 'high' }));

    const sessionId = 'session-1';
    expect(agy.paramsOf('session/set_config_option')).toEqual([
      { sessionId, configId: 'model', value: 'model-a' }, { sessionId, configId: 'thought_level', value: 'low' },
      { sessionId, configId: 'thought_level', value: 'high' },
      { sessionId, configId: 'model', value: 'model-b' }, { sessionId, configId: 'thought_level', value: 'high' },
    ]);
  });
});

describe('interrupted agy turns', () => {
  // Principle: Mock only at the edge.
  it('stops the process after a failed turn and starts a new session for the next one', async () => {
    const answers = [() => { throw new Error('agy crashed'); }, () => ({ stopReason: 'end_turn' })];
    const agy = fakeAgyProcess(() => answers.shift()?.());
    const threads = new AgyThreads(agy.start);

    const outcomes = await Promise.allSettled([threads.run('thread', request()), threads.run('thread', request())]);

    expect(outcomes).toMatchObject([{ status: 'rejected', reason: { message: 'agy crashed' } }, { status: 'fulfilled' }]);
    expect(agy.lifecycle()).toEqual(['start', 'stop', 'start']);
    expect(agy.paramsOf('session/prompt')).toEqual([promptAfter(0, 'session-1'), promptAfter(0, 'session-2')]);
  });

  // Principle: Mock only at the edge.
  it('asks agy to cancel the running prompt on abort', async () => {
    const controller = new AbortController();
    const agy = fakeAgyProcess(() => { controller.abort(); return { stopReason: 'cancelled' }; });
    const threads = new AgyThreads(agy.start);

    await threads.run('thread', request({ signal: controller.signal }));

    expect(agy.events.filter(item => item.event === 'notify')).toEqual([
      { event: 'notify', method: 'session/cancel', params: { sessionId: 'session-1' } },
    ]);
  });

  // Principle: Feed input, check the return value.
  it('finishes one turn before it starts the next on the same key', async () => {
    const order: string[] = [];
    const agy = fakeAgyProcess(async () => {
      order.push('begin');
      await new Promise(resolve => setImmediate(resolve));
      order.push('end');
      return { stopReason: 'end_turn' };
    });
    const threads = new AgyThreads(agy.start);

    await Promise.all([threads.run('thread', request()), threads.run('thread', request())]);

    expect(order).toEqual(['begin', 'end', 'begin', 'end']);
  });
});

describe('agy after a cancel request', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Principle: Mock only at the edge.
  it('is stopped after 10 seconds of silence and the next turn resumes its session with only the new input', async () => {
    const controller = new AbortController();
    const answers = [() => new Promise(() => {}), () => ({ stopReason: 'end_turn' })];
    const agy = fakeAgyProcess(() => answers.shift()?.());
    const threads = new AgyThreads(agy.start);
    const turns = Promise.allSettled([threads.run('thread', request({ signal: controller.signal })), threads.run('thread', request())]);
    await vi.advanceTimersByTimeAsync(0);

    controller.abort();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await turns).toMatchObject([{ status: 'rejected' }, { status: 'fulfilled', value: { stopReason: 'end_turn' } }]);
    expect(agy.lifecycle()).toEqual(['start', 'stop', 'start']);
    expect(agy.paramsOf('session/new')).toHaveLength(1);
    expect(agy.paramsOf('session/resume')).toMatchObject([{ sessionId: 'session-1' }]);
    expect(agy.paramsOf('session/prompt')).toEqual([promptAfter(0, 'session-1'), promptAfter(1, 'session-1')]);
  });

  // Principle: Mock only at the edge.
  it('keeps its session when it answers just in time', async () => {
    const controller = new AbortController();
    const durations = [9_999, 0];
    const agy = fakeAgyProcess(() => new Promise(resolve => setTimeout(() => resolve({ stopReason: 'cancelled' }), durations.shift())));
    const threads = new AgyThreads(agy.start);
    const turns = Promise.all([threads.run('thread', request({ signal: controller.signal })), threads.run('thread', request())]);
    await vi.advanceTimersByTimeAsync(0);

    controller.abort();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(await turns).toHaveLength(2);
    expect(agy.lifecycle()).toEqual(['start']);
    expect(agy.paramsOf('session/prompt')).toEqual([promptAfter(0, 'session-1'), promptAfter(1, 'session-1')]);
  });
});

describe('agy that stays silent during setup', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Principle: because a test that fails on every refactor trains the team to ignore failures
  it.each(['initialize', 'session/new', 'session/set_config_option'])('is stopped 10 seconds after an abort in %s so the next turn starts fresh', async silentCall => {
    const controller = new AbortController();
    const agy = fakeAgyProcess(undefined, { [silentCall]: ['silent'] });
    const threads = new AgyThreads(agy.start);
    const turns = Promise.allSettled([threads.run('thread', request({ signal: controller.signal })), threads.run('thread', request())]);
    await vi.advanceTimersByTimeAsync(0);

    controller.abort();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await turns).toMatchObject([{ status: 'rejected' }, { status: 'fulfilled', value: { stopReason: 'end_turn' } }]);
    expect(agy.lifecycle()).toEqual(['start', 'stop', 'start']);
    expect(agy.paramsOf('session/prompt')).toEqual([promptAfter(0, expect.any(String))]);
  });
});

describe('idle agy threads', () => {
  const idleLimit = 1000;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Principle: because a test that fails on every refactor trains the team to ignore failures
  it.each([
    { state: 'keeps the process just before the limit', waited: idleLimit - 1, lifecycle: ['start'] },
    { state: 'stops the process at the limit', waited: idleLimit, lifecycle: ['start', 'stop'] },
  ])('$state', async ({ waited, lifecycle }) => {
    const agy = fakeAgyProcess();
    const threads = new AgyThreads(agy.start, idleLimit);
    await threads.run('thread', request());

    await vi.advanceTimersByTimeAsync(waited);

    expect(agy.lifecycle()).toEqual(lifecycle);
  });

  // Principle: Mock only at the edge.
  it('does not stop a turn that runs longer than the limit', async () => {
    const durations = [0, idleLimit * 5];
    const agy = fakeAgyProcess(() => new Promise(resolve => setTimeout(() => resolve({ stopReason: 'end_turn' }), durations.shift())));
    const threads = new AgyThreads(agy.start, idleLimit);
    const turns = [threads.run('thread', request())];
    await vi.advanceTimersByTimeAsync(0);
    turns.push(threads.run('thread', request()));

    await vi.advanceTimersByTimeAsync(idleLimit * 5);

    expect(await Promise.all(turns)).toEqual([{ stopReason: 'end_turn' }, { stopReason: 'end_turn' }]);
    expect(agy.lifecycle()).toEqual(['start']);
  });
});
