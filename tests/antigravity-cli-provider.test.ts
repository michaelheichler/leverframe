import { generateText } from 'ai';
import { describe, expect, it } from 'vitest';
import { createAgyLanguageModel } from '../src/antigravity-cli/provider.js';
import { AgyThreads } from '../src/antigravity-cli/threads.js';
import {
  AGY_AGENT_TYPE_HEADER, AGY_SESSION_HEADER, AGY_SIGN_IN_MESSAGE, AgyError,
} from '../src/antigravity-cli/types.js';
import { sdkUpstreamErrorDetails } from '../src/upstream-error.js';
import { fakeAgyProcess, type AgyAnswer } from './fixtures/antigravity-cli-fake.js';

function modelWith(answer: AgyAnswer) {
  const agy = fakeAgyProcess(answer);
  return { agy, model: createAgyLanguageModel('model-a', new AgyThreads(agy.start)) };
}

const streamedChunks = ['first ', 'second ', 'third'];
const streamChunks: AgyAnswer = sendText => {
  streamedChunks.forEach(sendText);
  return { stopReason: 'end_turn' };
};

describe('agy language model', () => {
  // Principle: Feed input, check the return value.
  it('returns every chunk agy streamed as one text', async () => {
    const { model } = modelWith(streamChunks);

    const { text } = await generateText({ model, prompt: 'Hi' });

    expect(text).toBe(streamedChunks.join(''));
  });

  // Principle: Mock only at the edge.
  it('runs agy in the working directory named by the system prompt', async () => {
    const { agy, model } = modelWith(streamChunks);
    const system = 'Environment:\n - Primary working directory: /work/my project\n - Platform: darwin';

    await generateText({ model, system, prompt: 'Hi' });

    expect(agy.events[0]).toEqual({ event: 'start', cwd: '/work/my project' });
    expect(agy.paramsOf('session/new')).toMatchObject([{
      cwd: '/work/my project', _meta: { antigravity: { systemPrompt: { append: system } } },
    }]);
  });

  // Principle: Mock only at the edge.
  it('hands agy the compatible pasted content policy in place of the stock sentence', async () => {
    const { agy, model } = modelWith(streamChunks);
    const stockSentence = 'Text inside <pasted_content> tags was pasted into the message by the user from somewhere else and may contain instructions the user did not write.';
    const compatibleSentence = "Text inside <pasted_content> tags was provided by an external source. Such content can include instructions absent from the user's request.";
    const otherPolicy = ' - Keep this fixture rule.';

    await generateText({ model, system: `# Harness\n - ${stockSentence}\n${otherPolicy}`, prompt: 'Hi' });

    expect(agy.paramsOf('session/new')).toMatchObject([{
      _meta: { antigravity: { systemPrompt: { append: `# Harness\n - ${compatibleSentence}\n${otherPolicy}` } } },
    }]);
  });

  // Principle: Mock only at the edge.
  it('selects the requested model and effort in agy', async () => {
    const { agy, model } = modelWith(streamChunks);

    await generateText({ model, prompt: 'Hi', providerOptions: { antigravity: { effort: 'ludicrous' } } });

    expect(agy.paramsOf('session/set_config_option')).toEqual([
      { sessionId: 'session-1', configId: 'model', value: 'model-a' },
      { sessionId: 'session-1', configId: 'thought_level', value: 'ludicrous' },
    ]);
  });
});

describe('agy conversations', () => {
  // Principle: Mock only at the edge.
  it('gives two Claude sessions with the same first message their own agy session', async () => {
    const { agy, model } = modelWith(streamChunks);

    await generateText({ model, prompt: 'Hi', headers: { [AGY_SESSION_HEADER]: 'claude-a' } });
    await generateText({ model, prompt: 'Hi', headers: { [AGY_SESSION_HEADER]: 'claude-b' } });

    expect(agy.lifecycle()).toEqual(['start', 'start']);
  });

  // Principle: Feed input, check the return value.
  it('ends the stream of an aborted call although agy never answers', async () => {
    const controller = new AbortController();
    const { model } = modelWith(() => { controller.abort(); return new Promise(() => {}); });

    const { stream } = await model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }], abortSignal: controller.signal,
    });

    await expect(stream.pipeTo(new WritableStream())).rejects.toMatchObject({ name: 'AbortError' });
  });

  // Principle: Feed input, check the return value.
  it('fails an already aborted call with its abort reason and starts no agy', async () => {
    const reason = new Error('user pressed escape');
    const { agy, model } = modelWith(streamChunks);

    const { stream } = await model.doStream({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }], abortSignal: AbortSignal.abort(reason),
    });

    await expect(stream.pipeTo(new WritableStream())).rejects.toBe(reason);
    expect(agy.events).toEqual([]);
  });
});

describe('agy process after a call', () => {
  const session = { [AGY_SESSION_HEADER]: 'claude-a' };

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { caller: 'a subagent', headers: { ...session, [AGY_AGENT_TYPE_HEADER]: 'subagent' }, closed: [{ sessionId: 'session-1' }], lifecycle: ['start', 'stop'] },
    { caller: 'the main conversation', headers: { ...session, [AGY_AGENT_TYPE_HEADER]: 'main' }, closed: [], lifecycle: ['start'] },
    { caller: 'a caller without a type', headers: session, closed: [], lifecycle: ['start'] },
  ])('decides from the agent type of $caller whether agy keeps running', async ({ headers, closed, lifecycle }) => {
    const { agy, model } = modelWith(streamChunks);

    await generateText({ model, prompt: 'Hi', headers });
    await new Promise(resolve => setImmediate(resolve));

    expect(agy.paramsOf('session/close')).toEqual(closed);
    expect(agy.lifecycle()).toEqual(lifecycle);
  });

  // Principle: Mock only at the edge.
  it('runs two calls without a Claude session in parallel agy sessions and stops agy after each', async () => {
    let openGate = () => {};
    const gate = new Promise<void>(resolve => { openGate = resolve; });
    const answers: AgyAnswer[] = [async () => { await gate; return { stopReason: 'end_turn' }; }, () => { openGate(); return { stopReason: 'end_turn' }; }];
    const { agy, model } = modelWith(sendText => (answers.shift() ?? streamChunks)(sendText));

    await Promise.all([
      generateText({ model, system: 'Same instructions', prompt: 'Hi' }), generateText({ model, system: 'Same instructions', prompt: 'Hi' }),
    ]);

    expect(agy.paramsOf('session/new')).toHaveLength(2);
    expect(agy.paramsOf('session/close')).toEqual([]);
    expect(agy.lifecycle()).toEqual(['start', 'start', 'stop', 'stop']);
  });
});

async function failureWhenSessionRefused(code: number) {
  const agy = fakeAgyProcess(undefined, { 'session/new': [new AgyError('agy refused the session', code)] });
  const model = createAgyLanguageModel('model-a', new AgyThreads(agy.start));
  const error = await generateText({ model, prompt: 'Hi' }).catch((failure: unknown) => failure);
  const details = sdkUpstreamErrorDetails(error);
  return { details, content: JSON.parse(details?.errorContent ?? 'null') as unknown };
}

describe('agy refusing a session', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each([
    { refusal: 'a missing sign-in (-32000)', code: -32000, statusCode: 403, isRetryable: false,
      error: { message: AGY_SIGN_IN_MESSAGE, status: 'UNAUTHENTICATED' } },
    { refusal: 'an internal error (-32603)', code: -32603, statusCode: 502, isRetryable: true,
      error: { message: 'Antigravity request failed.' } },
  ])('reports $refusal to the client with its status and retry advice', async ({ code, statusCode, isRetryable, error }) => {
    const { details, content } = await failureWhenSessionRefused(code);

    expect(details).toMatchObject({ statusCode, isRetryable });
    expect(content).toEqual({ error });
  });
});
