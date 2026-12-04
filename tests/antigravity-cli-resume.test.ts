import type { LanguageModelV4Prompt } from '@ai-sdk/provider';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextAgyTurn } from '../src/antigravity-cli/history.js';
import { AgyThreads, type AgyTurnRequest } from '../src/antigravity-cli/threads.js';
import { fakeAgyProcess, type AgyAnswer } from './fixtures/antigravity-cli-fake.js';

const firstPrompt: LanguageModelV4Prompt = [{ role: 'user', content: [{ type: 'text', text: 'Read the file' }] }];
const secondPrompt: LanguageModelV4Prompt = [
  ...firstPrompt,
  { role: 'assistant', content: [{ type: 'text', text: 'It says hello' }] },
  { role: 'user', content: [{ type: 'text', text: 'Now edit it' }] },
];
const newInput = [{ type: 'text', text: 'Now edit it' }];
const fullTranscript = [
  { type: 'text', text: '<conversation-so-far>\nUser:\nRead the file\n\nAssistant:\nIt says hello\n</conversation-so-far>' },
  ...newInput,
];

const answerWith = (text: string): AgyAnswer => sendText => { sendText(text); return { stopReason: 'end_turn' }; };
const sayHello = answerWith('It says hello');

function turn(prompt: LanguageModelV4Prompt, overrides: Partial<AgyTurnRequest> = {}): AgyTurnRequest {
  return {
    cwd: '/work', instructions: 'Use tabs', modelId: 'model-a', onUpdate: () => {},
    plan: known => nextAgyTurn(prompt, known), ...overrides,
  };
}

const warmLimit = 1000;
const resumeLimit = 5000;
const callers = [
  { caller: 'a subagent', keepWarm: false, closedAfter: 0 },
  { caller: 'the main conversation', keepWarm: true, closedAfter: warmLimit },
  { caller: 'a caller without a type', keepWarm: undefined, closedAfter: warmLimit },
];

describe('agy between turns', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Principle: because a test that fails on every refactor trains the team to ignore failures
  it.each(callers)('closes and stops agy $closedAfter ms after a turn of $caller', async ({ keepWarm, closedAfter }) => {
    const agy = fakeAgyProcess(sayHello);
    const threads = new AgyThreads(agy.start, warmLimit, resumeLimit);
    await threads.run('thread', turn(firstPrompt, { keepWarm }));

    await vi.advanceTimersByTimeAsync(closedAfter);

    expect(agy.paramsOf('session/close')).toEqual([{ sessionId: 'session-1' }]);
    expect(agy.lifecycle()).toEqual(['start', 'stop']);
  });

  // Principle: Mock only at the edge.
  it('keeps agy running for the main conversation until the warm limit', async () => {
    const agy = fakeAgyProcess(sayHello);
    const threads = new AgyThreads(agy.start, warmLimit, resumeLimit);
    await threads.run('thread', turn(firstPrompt, { keepWarm: true }));

    await vi.advanceTimersByTimeAsync(warmLimit - 1);

    expect(agy.paramsOf('session/close')).toEqual([]);
    expect(agy.lifecycle()).toEqual(['start']);
  });
});

describe('agy session on the next turn', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Principle: because a test that fails on every refactor trains the team to ignore failures
  it.each(callers)('resumes the closed session of $caller and sends only the new input', async ({ keepWarm, closedAfter }) => {
    const agy = fakeAgyProcess(sayHello);
    const threads = new AgyThreads(agy.start, warmLimit, resumeLimit);
    await threads.run('thread', turn(firstPrompt, { keepWarm }));
    await vi.advanceTimersByTimeAsync(closedAfter);

    await threads.run('thread', turn(secondPrompt, { keepWarm }));

    expect(agy.paramsOf('session/new')).toHaveLength(1);
    expect(agy.paramsOf('session/resume')).toMatchObject([{ sessionId: 'session-1' }]);
    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-1', prompt: newInput });
  });

  // Principle: Mock only at the edge.
  it('forgets the session after the resume limit and starts a new one with the full transcript', async () => {
    const agy = fakeAgyProcess(sayHello);
    const threads = new AgyThreads(agy.start, warmLimit, resumeLimit);
    await threads.run('thread', turn(firstPrompt, { keepWarm: false }));
    await vi.advanceTimersByTimeAsync(resumeLimit);

    await threads.run('thread', turn(secondPrompt, { keepWarm: false }));

    expect(agy.paramsOf('session/resume')).toEqual([]);
    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-2', prompt: fullTranscript });
  });

  // Principle: Mock only at the edge.
  it('sends the full transcript after an abort while session/new was pending', async () => {
    const controller = new AbortController();
    const agy = fakeAgyProcess(sayHello, { 'session/resume': ['fail', 'fail'], 'session/new': ['answer', 'silent'] });
    const threads = new AgyThreads(agy.start, warmLimit, resumeLimit);
    await threads.run('thread', turn(firstPrompt, { keepWarm: false }));
    const later = Promise.allSettled([
      threads.run('thread', turn(secondPrompt, { keepWarm: false, signal: controller.signal })),
      threads.run('thread', turn(secondPrompt, { keepWarm: false })),
    ]);
    await vi.advanceTimersByTimeAsync(0);

    controller.abort();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await later).toMatchObject([{ status: 'rejected' }, { status: 'fulfilled' }]);
    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-2', prompt: fullTranscript });
  });
});

describe('agy sessions that cannot continue', () => {
  // Principle: Mock only at the edge.
  it('starts a new session with the full transcript when agy cannot resume', async () => {
    const agy = fakeAgyProcess(sayHello, { 'session/resume': ['fail'] });
    const threads = new AgyThreads(agy.start);
    await threads.run('thread', turn(firstPrompt, { keepWarm: false }));

    await threads.run('thread', turn(secondPrompt, { keepWarm: false }));

    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-2', prompt: fullTranscript });
  });

  // Principle: Mock only at the edge.
  it('forgets the session after a failure that is not an abort', async () => {
    const answers: AgyAnswer[] = [sayHello, () => { throw new Error('agy crashed'); }];
    const agy = fakeAgyProcess(sendText => (answers.shift() ?? sayHello)(sendText));
    const threads = new AgyThreads(agy.start);
    await threads.run('thread', turn(firstPrompt, { keepWarm: false }));
    await threads.run('thread', turn(secondPrompt, { keepWarm: false })).catch(() => {});

    await threads.run('thread', turn(secondPrompt, { keepWarm: false }));

    expect(agy.paramsOf('session/resume')).toHaveLength(1);
    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-2', prompt: fullTranscript });
  });

  // Principle: Mock only at the edge.
  it('appends the instructions when it opens and when it resumes a session', async () => {
    const agy = fakeAgyProcess(sayHello);
    const threads = new AgyThreads(agy.start);
    await threads.run('thread', turn(firstPrompt, { keepWarm: false }));

    await threads.run('thread', turn(secondPrompt, { keepWarm: false }));

    const instructions = { _meta: { antigravity: { systemPrompt: { append: 'Use tabs' } } } };
    expect([...agy.paramsOf('session/new'), ...agy.paramsOf('session/resume')]).toMatchObject([
      { cwd: '/work', ...instructions }, { sessionId: 'session-1', cwd: '/work', ...instructions },
    ]);
  });
});

describe('agy answer in the history', () => {
  // Principle: Mock only at the edge.
  it('sends only the new input when the history holds the answer agy streamed, spacing aside', async () => {
    const agy = fakeAgyProcess(answerWith('It says  hello\n'));
    const threads = new AgyThreads(agy.start);
    await threads.run('thread', turn(firstPrompt));

    await threads.run('thread', turn(secondPrompt));

    expect(agy.paramsOf('session/new')).toHaveLength(1);
    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-1', prompt: newInput });
  });

  // Principle: Mock only at the edge.
  it('starts a new session with the full transcript when another model wrote the answer', async () => {
    const agy = fakeAgyProcess(answerWith('Something else'));
    const threads = new AgyThreads(agy.start);
    await threads.run('thread', turn(firstPrompt));

    await threads.run('thread', turn(secondPrompt));

    expect(agy.paramsOf('session/new')).toHaveLength(2);
    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-2', prompt: fullTranscript });
  });
});

describe('one-off agy threads', () => {
  // Principle: Mock only at the edge.
  it('stops agy right after the turn without closing the session', async () => {
    const agy = fakeAgyProcess(sayHello);
    const threads = new AgyThreads(agy.start);

    await threads.run('thread', turn(firstPrompt, { once: true }));

    expect(agy.paramsOf('session/close')).toEqual([]);
    expect(agy.lifecycle()).toEqual(['start', 'stop']);
  });

  // Principle: Mock only at the edge.
  it('starts a new session on the next turn instead of resuming', async () => {
    const agy = fakeAgyProcess(sayHello);
    const threads = new AgyThreads(agy.start);
    await threads.run('thread', turn(firstPrompt, { once: true }));

    await threads.run('thread', turn(secondPrompt));

    expect(agy.paramsOf('session/resume')).toEqual([]);
    expect(agy.paramsOf('session/prompt').at(-1)).toEqual({ sessionId: 'session-2', prompt: fullTranscript });
  });
});
