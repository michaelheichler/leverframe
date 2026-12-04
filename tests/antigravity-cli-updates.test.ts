import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import { AgyTurnStream, agyAnswerChunk, agyResetDelayMs } from '../src/antigravity-cli/updates.js';
import { AntigravityError } from '../src/antigravity/types.js';
import { textUpdate } from './fixtures/antigravity-cli-fake.js';

const answer = (text: string) => textUpdate('agent_message_chunk', text);
const thought = (text: string) => textUpdate('agent_thought_chunk', text);
const toolCall = (title: string) => ({ sessionId: 'session', update: { sessionUpdate: 'tool_call', toolCallId: 'tool-a', title } });

const recordedQuotaUpdates = [
  { sessionId: 'SESSION', update: { sessionUpdate: 'usage_update', used: 0, size: 1048576 } },
  { sessionId: 'SESSION', update: { sessionUpdate: 'session_info_update', title: 'Read Note.txt Content' } },
  { sessionId: 'SESSION', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text',
    text: '\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 109h26m30s.\n' } } },
];

function receive(updates: unknown[]) {
  const parts: LanguageModelV4StreamPart[] = [];
  const stream = new AgyTurnStream(part => parts.push(part));
  updates.forEach(update => stream.accept(update));
  return { parts, finish: (result: unknown) => { stream.finish(result); return parts; } };
}

function deltas(parts: LanguageModelV4StreamPart[]) {
  return parts.flatMap(part => part.type === 'text-delta' || part.type === 'reasoning-delta' ? [[part.type, part.delta]] : []);
}

describe('agy turn as a model stream', () => {
  // Principle: Prefer output based tests.
  it('turns reasoning and text chunks into two ordered blocks', () => {
    const { finish } = receive([thought('Look'), thought(' closer'), answer('Hello'), answer(' world')]);

    const parts = finish({ stopReason: 'end_turn' });

    const [reasoning, text] = parts.flatMap(part => part.type === 'reasoning-start' || part.type === 'text-start' ? [part.id] : []);
    expect(reasoning).not.toBe(text);
    expect(parts).toMatchObject([
      { type: 'reasoning-start', id: reasoning }, { type: 'reasoning-delta', id: reasoning, delta: 'Look' },
      { type: 'reasoning-delta', id: reasoning, delta: ' closer' }, { type: 'reasoning-end', id: reasoning },
      { type: 'text-start', id: text }, { type: 'text-delta', id: text, delta: 'Hello' },
      { type: 'text-delta', id: text, delta: ' world' }, { type: 'text-end', id: text },
      { type: 'finish', finishReason: { unified: 'stop', raw: 'end_turn' } },
    ]);
  });

  // Principle: Prefer output based tests.
  it('shows a tool call as a reasoning line between two answers', () => {
    const { finish } = receive([answer('Reading.'), toolCall('Read note.txt'), answer('Done.')]);

    const parts = finish({ stopReason: 'end_turn' });

    expect(deltas(parts)).toEqual([
      ['text-delta', 'Reading.'], ['reasoning-delta', expect.stringContaining('Read note.txt')], ['text-delta', 'Done.'],
    ]);
  });
});

describe('agy quota notice', () => {
  // Principle: because state checks take more lines than output checks
  it.each([
    { report: 'no usage', result: { stopReason: 'end_turn' } },
    { report: 'a usage object without token counts', result: { stopReason: 'end_turn', usage: {} } },
  ])('fails the recorded quota turn with $report with status 429 and shows none of it as an answer', ({ result }) => {
    const { parts, finish } = receive(recordedQuotaUpdates);

    const finishTurn = () => finish(result);

    expect(finishTurn).toThrow(expect.objectContaining({
      constructor: AntigravityError, statusCode: 429, reason: 'RESOURCE_EXHAUSTED', retryAfterMs: 393_990_000,
    }));
    expect(parts).toEqual([]);
  });

  // Principle: because state checks take more lines than output checks
  it.each([
    { position: 'inside the first chunk', chunks: ['Careful ⚠ here'] },
    { position: 'at the start of a later chunk', chunks: ['Careful: ', '⚠ here'] },
  ])('keeps a normal answer with the warning sign $position', ({ chunks }) => {
    const { finish } = receive(chunks.map(answer));

    const parts = finish({ stopReason: 'end_turn' });

    expect(deltas(parts)).toEqual(chunks.map(chunk => ['text-delta', chunk]));
  });
});

describe('agy warning text and token usage', () => {
  const warning = '⚠ Check the disk space first.';
  const quotaWarning = '⚠ Daily LIMIT reached.';

  // Principle: because state checks take more lines than output checks
  it.each([
    { kind: 'quota notice', earlier: 'a thought', update: thought('Look'), notice: quotaWarning, statusCode: 429, reason: 'RESOURCE_EXHAUSTED' },
    { kind: 'quota notice', earlier: 'a tool call', update: toolCall('Read note.txt'), notice: quotaWarning, statusCode: 429, reason: 'RESOURCE_EXHAUSTED' },
    { kind: 'other notice', earlier: 'a thought', update: thought('Look'), notice: warning, statusCode: 502, reason: 'UNAVAILABLE' },
    { kind: 'other notice', earlier: 'a tool call', update: toolCall('Read note.txt'), notice: warning, statusCode: 502, reason: 'UNAVAILABLE' },
    { kind: 'notice with "limit" inside a word', earlier: 'a thought', update: thought('Look'), notice: '⚠ Unlimited retries disabled', statusCode: 502, reason: 'UNAVAILABLE' },
    { kind: 'rate limit notice', earlier: 'a thought', update: thought('Look'), notice: '⚠ rate limit hit', statusCode: 429, reason: 'RESOURCE_EXHAUSTED' },
  ])('fails a $kind after $earlier with status $statusCode when agy reports no usage', ({ update, notice, statusCode, reason }) => {
    const { finish } = receive([update, answer(notice)]);

    const finishTurn = () => finish({ stopReason: 'end_turn' });

    expect(finishTurn).toThrow(expect.objectContaining({ constructor: AntigravityError, statusCode, reason }));
  });

  // Principle: because state checks take more lines than output checks
  it.each([
    { next: 'a thought', update: thought('Retrying') },
    { next: 'a tool call', update: toolCall('Read note.txt') },
  ])('shows a warning followed by $next as a reasoning line and never as text', ({ update }) => {
    const { finish } = receive([answer(`\n${warning}`), update]);

    const parts = finish({ stopReason: 'end_turn', usage: { inputTokens: 90, outputTokens: 12 } });

    expect(deltas(parts)).toEqual([['reasoning-delta', '\n[agy] ⚠ Check the disk space first.\n'], ['reasoning-delta', expect.any(String)]]);
  });

  // Principle: because state checks take more lines than output checks
  it.each([
    { position: 'at the start of the turn', earlier: [] },
    { position: 'after a thought', earlier: [thought('Look')] },
  ])('keeps a warning $position as an answer when agy reports usage', ({ earlier }) => {
    const { finish } = receive([...earlier, answer(warning)]);

    const parts = finish({ stopReason: 'end_turn', usage: { inputTokens: 90, outputTokens: 12 } });

    expect(deltas(parts).at(-1)).toEqual(['text-delta', warning]);
  });
});

describe('agy warning moved to reasoning', () => {
  // Principle: because state checks take more lines than output checks
  it.each([
    { kind: 'quota notice', later: 'a thought', updates: [answer('⚠ Daily quota used up.'), thought('Retrying')], statusCode: 429, reason: 'RESOURCE_EXHAUSTED' },
    { kind: 'other notice', later: 'a tool call', updates: [answer('⚠ Check the disk space first.'), toolCall('Read note.txt')], statusCode: 502, reason: 'UNAVAILABLE' },
    { kind: 'other notice', later: 'a thought and a tool call',
      updates: [answer('⚠ Check the disk space first.'), thought('Retrying'), toolCall('Read note.txt')], statusCode: 502, reason: 'UNAVAILABLE' },
  ])('still fails a $kind followed by $later when agy reports no usage', ({ updates, statusCode, reason }) => {
    const { finish } = receive(updates);

    const finishTurn = () => finish({ stopReason: 'end_turn' });

    expect(finishTurn).toThrow(expect.objectContaining({ constructor: AntigravityError, statusCode, reason }));
  });
});

describe('agy answer chunks', () => {
  // Principle: because state checks take more lines than output checks
  it.each([
    { update: 'an answer chunk', params: answer('Hello'), text: 'Hello' },
    { update: 'a thought chunk', params: thought('Hmm'), text: '' },
    { update: 'a tool call', params: toolCall('Read note.txt'), text: '' },
    { update: 'no update', params: undefined, text: '' },
  ])('reads the answer text of $update', ({ params, text }) => {
    const chunk = agyAnswerChunk(params);

    expect(chunk).toBe(text);
  });
});

describe('agy quota reset time', () => {
  // Principle: because state checks take more lines than output checks
  it.each([
    { notice: 'Resets in 109h26m30s.', delayMs: 393_990_000 },
    { notice: 'Resets in 1d2h3m4s.', delayMs: 93_784_000 },
    { notice: 'Resets in 2d.', delayMs: 172_800_000 },
    { notice: 'Resets in 45m', delayMs: 2_700_000 },
    { notice: 'Resets in 30s', delayMs: 30_000 },
    { notice: 'Resets in soon', delayMs: undefined },
    { notice: 'Individual quota reached.', delayMs: undefined },
  ])('reads "$notice" as $delayMs ms', ({ notice, delayMs }) => {
    const delay = agyResetDelayMs(notice);

    expect(delay).toBe(delayMs);
  });
});

describe('agy token usage', () => {
  // Principle: because state checks take more lines than output checks
  it.each([
    { report: 'no usage', result: { stopReason: 'end_turn' }, usage: { inputTokens: {}, outputTokens: {} } },
    { report: 'usage with a real zero', result: { usage: { inputTokens: 90, cachedReadTokens: 0, outputTokens: 12, thoughtTokens: 5 } },
      usage: { inputTokens: { total: 90, cacheRead: 0 }, outputTokens: { total: 12, reasoning: 5 } } },
  ])('keeps unreported counts undefined for $report', ({ result, usage }) => {
    const { finish } = receive([answer('Hello')]);

    const parts = finish(result);

    expect(parts.at(-1)).toEqual({ type: 'finish', finishReason: expect.anything(), usage });
  });
});
