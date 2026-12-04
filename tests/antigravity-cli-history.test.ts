import type { LanguageModelV4Message, LanguageModelV4Prompt, LanguageModelV4ToolResultPart } from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import { agyAnswerHash, nextAgyTurn } from '../src/antigravity-cli/history.js';

const system = (content: string): LanguageModelV4Message => ({ role: 'system', content });
const user = (...texts: string[]): LanguageModelV4Message => ({ role: 'user', content: texts.map(text => ({ type: 'text', text })) });
const assistant = (text: string): LanguageModelV4Message => ({ role: 'assistant', content: [{ type: 'text', text }] });

const firstTurn: LanguageModelV4Prompt = [system('Leading instruction'), user('Project notes', 'Read the file')];
const answeredTurns = [...firstTurn, assistant('It says hello'), user('Now edit it'), assistant('Edited')];

const knownAfter = (prompt: LanguageModelV4Prompt, agyAnswer: string) => [...nextAgyTurn(prompt, []).historyHashes, agyAnswerHash(agyAnswer) ?? ''];

const knownInputs = knownAfter([...firstTurn, assistant('It says hello'), user('Now edit it')], 'Edited');

describe('input for a running agy session', () => {
  // Principle: Prefer output based tests.
  it('sends only the appended user message', () => {
    const turn = nextAgyTurn([...answeredTurns, user('Run the tests')], knownInputs);

    expect(turn).toMatchObject({ startsNewSession: false, blocks: [{ type: 'text', text: 'Run the tests' }] });
  });

  // Principle: Prefer output based tests.
  it('sends a late system message as a reminder next to the new user message', () => {
    const turn = nextAgyTurn([...answeredTurns, system('Plan mode is on'), user('Continue')], knownInputs);

    expect(turn).toMatchObject({ startsNewSession: false, blocks: [
      { type: 'text', text: '<system-reminder>\nPlan mode is on\n</system-reminder>' },
      { type: 'text', text: 'Continue' },
    ] });
  });
});

describe('input for a new agy session', () => {
  // Principle: Prefer output based tests.
  it('sends the full first user input without the leading instructions', () => {
    const turn = nextAgyTurn(firstTurn, []);

    expect(turn).toMatchObject({ startsNewSession: true, blocks: [
      { type: 'text', text: 'Project notes' }, { type: 'text', text: 'Read the file' },
    ] });
  });

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { change: 'compaction', earlier: [user('Summary of the work'), user('Keep the tests green'), assistant('Understood')],
      transcript: 'User:\nSummary of the work\n\nUser:\nKeep the tests green\n\nAssistant:\nUnderstood' },
    { change: 'a rewind', earlier: [user('Project notes', 'Read the file'), assistant('It says hello')], transcript: 'User:\nProject notes\nRead the file\n\nAssistant:\nIt says hello' },
  ])('puts the earlier conversation into one block after $change', ({ earlier, transcript }) => {
    const turn = nextAgyTurn([system('Leading instruction'), ...earlier, user('Go on')], knownInputs);

    expect(turn).toMatchObject({ startsNewSession: true, blocks: [
      { type: 'text', text: `<conversation-so-far>\n${transcript}\n</conversation-so-far>` },
      { type: 'text', text: 'Go on' },
    ] });
  });

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { source: 'bytes', data: new Uint8Array([1, 2, 3]) },
    { source: 'base64 text', data: 'AQID' },
  ])('sends an image given as $source as an image block', ({ data }) => {
    const image: LanguageModelV4Message = { role: 'user', content: [
      { type: 'text', text: 'What is this?' }, { type: 'file', mediaType: 'image/png', data: { type: 'data', data } },
    ] };

    const turn = nextAgyTurn([image], []);

    expect(turn.blocks).toEqual([{ type: 'text', text: 'What is this?' }, { type: 'image', mimeType: 'image/png', data: 'AQID' }]);
  });
});

const png = { type: 'image', mimeType: 'image/png', data: 'AQID' };
const pngFile = { type: 'file' as const, mediaType: 'image/png', data: { type: 'data' as const, data: 'AQID' } };
const screenshotCall: LanguageModelV4Message = {
  role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'screenshot', input: {} }],
};
const transcriptStart = '<conversation-so-far>\nUser:\nTake a screenshot\n\nAssistant:\n[tool call screenshot] {}\n\nTool result:\n';

describe('earlier conversation for a new agy session', () => {
  // Principle: Prefer output based tests.
  it('places an earlier user image as an image block between the transcript texts', () => {
    const earlier: LanguageModelV4Message = { role: 'user', content: [{ type: 'text', text: 'Look at this' }, pngFile] };

    const turn = nextAgyTurn([earlier, assistant('A cat'), user('And now?')], []);

    expect(turn.blocks).toEqual([
      { type: 'text', text: '<conversation-so-far>\nUser:\nLook at this\n' }, png,
      { type: 'text', text: '\n\nAssistant:\nA cat\n</conversation-so-far>' }, { type: 'text', text: 'And now?' },
    ]);
  });

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { result: 'an image', output: { type: 'content' as const, value: [pngFile] },
      blocks: [{ type: 'text', text: transcriptStart }, png, { type: 'text', text: '\n</conversation-so-far>' }] },
    { result: 'a PDF', output: { type: 'content' as const, value: [{ ...pngFile, mediaType: 'application/pdf' }] },
      blocks: [{ type: 'text', text: `${transcriptStart}[file application/pdf]\n</conversation-so-far>` }] },
    { result: 'a denied call', output: { type: 'execution-denied' as const },
      blocks: [{ type: 'text', text: `${transcriptStart}[tool call denied]\n</conversation-so-far>` }] },
  ])('shows a tool result with $result in the transcript', ({ output, blocks }) => {
    const result: LanguageModelV4ToolResultPart = { type: 'tool-result', toolCallId: 'call-1', toolName: 'screenshot', output };

    const turn = nextAgyTurn([user('Take a screenshot'), screenshotCall, { role: 'tool', content: [result] }], []);

    expect(turn.blocks).toEqual(blocks);
  });
});

const turnA: LanguageModelV4Prompt = [user('Pick a number')];
const readCall: LanguageModelV4Message = {
  role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-2', toolName: 'read_file', input: { path: 'n.txt' } }],
};
const readResult: LanguageModelV4Message = {
  role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call-2', toolName: 'read_file', output: { type: 'text', value: '42' } }],
};

describe('history answered by another model', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each([
    { foreign: 'a text answer', turnB: [user('Pick another'), assistant('The number is 42')],
      transcript: 'User:\nPick another\n\nAssistant:\nThe number is 42' },
    { foreign: 'a tool call and its result', turnB: [user('Read it'), readCall, readResult],
      transcript: 'User:\nRead it\n\nAssistant:\n[tool call read_file] {"path":"n.txt"}\n\nTool result:\n42' },
  ])('sends the full transcript when $foreign came from another model', ({ turnB, transcript }) => {
    const known = knownAfter(turnA, 'Seven');

    const turn = nextAgyTurn([...turnA, assistant('Seven'), ...turnB, user('Add them')], known);

    expect(turn).toMatchObject({ startsNewSession: true, blocks: [
      { type: 'text', text: `<conversation-so-far>\nUser:\nPick a number\n\nAssistant:\nSeven\n\n${transcript}\n</conversation-so-far>` },
      { type: 'text', text: 'Add them' },
    ] });
  });
});

describe('history answered by agy', () => {
  // Principle: Prefer output based tests.
  it('sends only the new input when agy streamed the same answer with other spacing', () => {
    const known = knownAfter(turnA, 'Seven  is\nmine\n');

    const turn = nextAgyTurn([...turnA, assistant('Seven is mine'), user('Pick another')], known);

    expect(turn).toEqual({ startsNewSession: false, blocks: [{ type: 'text', text: 'Pick another' }], historyHashes: expect.any(Array) });
  });

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { empty: 'no parts', content: [] },
    { empty: 'only reasoning', content: [{ type: 'reasoning' as const, text: 'Thinking' }] },
  ])('skips an assistant message with $empty', ({ content }) => {
    const known = knownAfter(turnA, 'Seven');

    const turn = nextAgyTurn([...turnA, assistant('Seven'), { role: 'assistant', content }, user('Pick another')], known);

    expect(turn).toMatchObject({ startsNewSession: false, blocks: [{ type: 'text', text: 'Pick another' }] });
  });
});
