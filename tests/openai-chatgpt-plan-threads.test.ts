import { jsonSchema, streamText, tool } from 'ai';
import { afterEach, expect, it, vi } from 'vitest';
import { createBuiltinOpenAiModel } from '../src/language-model-builtins.js';
import { createChatGptPlanFetch } from '../src/openai-chatgpt-plan-transport.js';
import { upstreamResponsesStream } from './fixtures/chatgpt-plan-responses.js';

const responsesUrl = 'https://chatgpt.com/backend-api/codex/responses';
const sessionKey = `relay-session-${'a'.repeat(32)}`;
const mainThread = `relay-thread-${'1'.repeat(32)}`;
const subagentThread = `relay-thread-${'2'.repeat(32)}`;
const schema = { type: 'object', properties: { path: { type: 'string' } } };
const liteProfile = { clientVersion: '0.170.0', responsesLite: true };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const functionTool = (name: string) => ({ type: 'function', name, description: `${name} a file`, parameters: schema });
const userMessage = (text: string) => ({ role: 'user', content: [{ type: 'input_text', text }] });
const assistantMessage = (text: string) => ({ role: 'assistant', content: [{ type: 'output_text', text }] });

function fakeUpstream() {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response('data: {}\n\n', { headers: { 'content-type': 'text/event-stream' } }));
}

function planTurn(thread: string, input: object[], toolNames: string[], extra: object = {}): RequestInit {
  return {
    method: 'POST',
    headers: { 'thread-id': thread },
    body: JSON.stringify({
      model: 'gpt-6.2-astra', stream: true, prompt_cache_key: sessionKey,
      input, tools: toolNames.map(functionTool), ...extra,
    }),
  };
}

function sentBodies(upstream: ReturnType<typeof fakeUpstream>) {
  return upstream.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

function itemsOfType(input: Array<{ type?: string }>, type: string) {
  return input.filter(item => item.type === type);
}

it('keeps the append-only tool history of a thread while another thread of the same session interleaves', async () => {
  vi.stubEnv('LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS', '1');
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);
  const mainOpening = [userMessage('Inspect the report.')];

  await send(responsesUrl, planTurn(mainThread, mainOpening, ['Read']));
  await send(responsesUrl, planTurn(subagentThread, [userMessage('Search the logs.')], ['Grep']));
  await send(responsesUrl, planTurn(mainThread, [...mainOpening, assistantMessage('Done.'), userMessage('Update it.')], ['Read', 'Write']));

  const [mainFirst, , mainSecond] = sentBodies(upstream);
  expect(mainSecond.tools).toEqual(mainFirst.tools);
  expect(mainSecond.input.slice(0, mainFirst.input.length)).toEqual(mainFirst.input);
  expect(mainSecond.input.at(-1)).toMatchObject({
    type: 'additional_tools', tools: [{ type: 'namespace', name: 'claude_code', tools: [{ name: 'Write' }] }],
  });
});

function diagnosticUpstream(ids: string[]) {
  const queue = [...ids];
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    const fixture = upstreamResponsesStream();
    return new Response((await fixture.text()).replaceAll('response-id', queue.shift()!), { headers: fixture.headers });
  });
}

it('compares each thread with its own previous response while threads of one session interleave', async () => {
  vi.stubEnv('LEVERFRAME_OPENAI_CACHE_DIAGNOSTICS', '1');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const upstream = diagnosticUpstream(['resp_main_one', 'resp_sub_one', 'resp_main_two']);
  const model = await createBuiltinOpenAiModel({
    npm: '@ai-sdk/openai', modelId: 'gpt-6.2-astra', apiKey: 'plan-token',
    authType: 'oauth', providerId: 'openai-chatgpt-plan', fetch: upstream,
  }, true);
  const turn = (thread: string, prompt: string) => streamText({
    model, prompt, maxRetries: 0, headers: { 'thread-id': thread },
    providerOptions: { openai: { promptCacheKey: sessionKey } },
  }).text;

  await turn(mainThread, 'Inspect the report.');
  await turn(subagentThread, 'Search the logs.');
  await turn(mainThread, 'Inspect the report.');

  expect(sentBodies(upstream).map(body => [body.prompt_cache_key, body.prompt_cache_options?.comparison_response_id])).toEqual([
    [sessionKey, undefined], [sessionKey, undefined], [sessionKey, 'resp_main_one'],
  ]);
});

it('moves tools into one leading additional_tools item for a Responses Lite model', async () => {
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream, undefined, liteProfile);

  await send(responsesUrl, planTurn(mainThread, [userMessage('Inspect the report.')], ['Write', 'Read'], {
    instructions: 'Follow the workspace rules.', reasoning: { effort: 'high' }, parallel_tool_calls: true,
  }));

  const [body] = sentBodies(upstream);
  expect(body).not.toHaveProperty('tools');
  expect(body).toMatchObject({ parallel_tool_calls: false, reasoning: { effort: 'high', context: 'all_turns' } });
  expect(body.input).toEqual([
    {
      type: 'additional_tools', id: expect.stringMatching(/^at_[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      role: 'developer',
      tools: [{ type: 'namespace', name: 'claude_code', description: 'Local Claude Code tools', tools: [
        { ...functionTool('Read'), strict: false }, { ...functionTool('Write'), strict: false },
      ] }],
    },
    { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Follow the workspace rules.' }] },
    userMessage('Inspect the report.'),
  ]);
  expect(new Headers(upstream.mock.calls[0]![1]!.headers).get('x-openai-internal-codex-responses-lite')).toBe('true');
});

it('sends a byte-identical leading tools item on the next turn of a Responses Lite conversation', async () => {
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream, undefined, liteProfile);
  const opening = [userMessage('Inspect the report.')];

  await send(responsesUrl, planTurn(mainThread, opening, ['Read', 'Write']));
  await send(responsesUrl, planTurn(mainThread, [...opening, assistantMessage('Done.'), userMessage('Update it.')], ['Read', 'Write']));

  const [first, second] = sentBodies(upstream);
  expect(JSON.stringify(second.input[0])).toBe(JSON.stringify(first.input[0]));
});

it.each([
  { label: 'another thread', thread: subagentThread, tools: ['Read', 'Write'] },
  { label: 'a different tool set', thread: mainThread, tools: ['Read'] },
])('gives the Responses Lite tools item a new id for $label', async ({ thread, tools }) => {
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream, undefined, liteProfile);

  await send(responsesUrl, planTurn(mainThread, [userMessage('Inspect the report.')], ['Read', 'Write']));
  await send(responsesUrl, planTurn(thread, [userMessage('Inspect the report.')], tools));

  const [first, second] = sentBodies(upstream);
  expect(second.input[0].id).not.toBe(first.input[0].id);
});

it('keeps the leading Responses Lite tools item fixed while append-only tools add a newly available tool', async () => {
  vi.stubEnv('LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS', '1');
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream, undefined, liteProfile);
  const opening = [userMessage('Inspect the report.')];

  await send(responsesUrl, planTurn(mainThread, opening, ['Read']));
  await send(responsesUrl, planTurn(mainThread, [...opening, assistantMessage('Done.'), userMessage('Update it.')], ['Read', 'Write']));

  const [first, second] = sentBodies(upstream);
  expect(JSON.stringify(second.input.slice(0, first.input.length))).toBe(JSON.stringify(first.input));
  expect(itemsOfType(second.input, 'additional_tools')).toEqual([
    first.input[0],
    expect.objectContaining({ tools: [expect.objectContaining({ name: 'claude_code', tools: [expect.objectContaining({ name: 'Write' })] })] }),
  ]);
  expect(second.input.at(-1)).toMatchObject({ type: 'additional_tools' });
});

it('keeps tools at the top level and omits the Lite header for a standard model', async () => {
  const upstream = fakeUpstream();
  const send = createChatGptPlanFetch({ accessToken: 'plan-token' }, upstream);

  await send(responsesUrl, planTurn(mainThread, [userMessage('Inspect the report.')], ['Read']));

  const [body] = sentBodies(upstream);
  expect(body.tools).toMatchObject([{ type: 'namespace', name: 'claude_code', tools: [{ name: 'Read' }] }]);
  expect(itemsOfType(body.input, 'additional_tools')).toEqual([]);
  expect(new Headers(upstream.mock.calls[0]![1]!.headers).has('x-openai-internal-codex-responses-lite')).toBe(false);
});

it('carries the catalog Responses Lite flag from the model spec into the request', async () => {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => upstreamResponsesStream());
  const model = await createBuiltinOpenAiModel({
    npm: '@ai-sdk/openai', modelId: 'gpt-6.2-luna', apiKey: 'plan-token', authType: 'oauth',
    providerId: 'openai-chatgpt-plan', useResponsesLite: true, fetch: upstream,
  }, true);

  await streamText({
    model, prompt: 'Hello', maxRetries: 0, tools: { Read: tool({ inputSchema: jsonSchema(schema as never) }) },
  }).text;

  const body = JSON.parse(String(upstream.mock.calls[0]![1]!.body));
  expect([body.tools, body.input[0].type]).toEqual([undefined, 'additional_tools']);
});
