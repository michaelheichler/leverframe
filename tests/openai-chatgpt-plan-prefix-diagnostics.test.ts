import { jsonSchema, streamText, tool, type ModelMessage } from 'ai';
import { afterEach, expect, it, vi } from 'vitest';
import { createBuiltinOpenAiModel } from '../src/language-model-builtins.js';
import { upstreamResponsesStream } from './fixtures/chatgpt-plan-responses.js';

const sessionKey = `relay-session-${'a'.repeat(32)}`;
const privateInstructions = 'PRIVATE INSTRUCTIONS FIXTURE';
const privateQuestion = 'PRIVATE QUESTION FIXTURE';
const prefixLog = '[leverframe openai prefix] ';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function openDiagnosticSession() {
  vi.stubEnv('LEVERFRAME_OPENAI_CACHE_DIAGNOSTICS', '1');
  vi.stubEnv('LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS', '0');
  const consoleLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  const fetchUpstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => upstreamResponsesStream());
  const model = await createBuiltinOpenAiModel({
    npm: '@ai-sdk/openai', modelId: 'gpt-6.2-astra', apiKey: 'fixture-token',
    authType: 'oauth', providerId: 'openai-chatgpt-plan', fetch: fetchUpstream,
  }, true);
  return {
    turn: (messages: ModelMessage[], key = sessionKey, tools = false, instructions = privateInstructions) => streamText({
      model, messages, maxRetries: 0,
      tools: {
        Read: tool({ inputSchema: jsonSchema({ type: 'object' }) }),
        ...(tools ? { Write: tool({ inputSchema: jsonSchema({ type: 'object' }) }) } : {}),
      },
      providerOptions: { openai: { promptCacheKey: key, instructions } },
    }).text,
    rejectNextTurn: () => fetchUpstream.mockImplementationOnce(async () => Response.json({
      error: { message: 'Fixture refusal' },
    }, { status: 400 })),
    requests: () => fetchUpstream.mock.calls.map(([url, init]) => {
      const request = new Request(url, init);
      return [request.url, request.method];
    }),
    log: () => consoleLog.mock.calls.map(([line]) => line).filter((line): line is string => typeof line === 'string'),
  };
}

function readPrefixDiagnostics(lines: string[]) {
  return lines.filter(line => line.startsWith(prefixLog)).map(line => JSON.parse(line.slice(prefixLog.length)));
}

const responsesPost = ['https://api.openai.com/v1/responses', 'POST'];

it.each([
  { scenario: 'an appended user item', extra: true, tools: false, instructions: privateInstructions, expected: 'none', shared: 2 },
  { scenario: 'a tool addition', extra: false, tools: true, instructions: privateInstructions, expected: 'tools', shared: 2 },
  { scenario: 'a developer instruction edit', extra: false, tools: false, instructions: 'CHANGED INSTRUCTIONS', expected: 'instructions', shared: 0 },
])('reports the changed prefix section for $scenario without logging input', async ({ extra, tools, instructions, expected, shared }) => {
  const session = await openDiagnosticSession();
  const initial: ModelMessage[] = [{ role: 'user', content: privateQuestion }];
  const second: ModelMessage[] = extra ? [...initial, { role: 'user', content: 'PRIVATE NEW QUESTION' }] : initial;
  await session.turn(initial);
  await session.turn(second, sessionKey, tools, instructions);

  expect(session.requests()).toEqual([responsesPost, responsesPost]);
  expect(readPrefixDiagnostics(session.log())).toEqual([{
    firstChangedSection: expected, sharedInputItems: shared, previousInputItems: 2, inputItems: extra ? 3 : 2,
  }]);
  expect(session.log().join('\n')).not.toMatch(/PRIVATE|CHANGED INSTRUCTIONS|relay-session|fixture-token|response-id/);
});

it('retains the last completed baseline after a failed request', async () => {
  const session = await openDiagnosticSession();
  const initial: ModelMessage[] = [{ role: 'user', content: privateQuestion }];
  await session.turn(initial);
  session.rejectNextTurn();
  await expect(Promise.resolve(session.turn([{ role: 'user', content: 'Failed edited question' }]))).rejects.toThrow();
  await session.turn([...initial, { role: 'user', content: 'Next question' }]);

  expect(session.requests()).toEqual([responsesPost, responsesPost, responsesPost]);
  expect(readPrefixDiagnostics(session.log())).toEqual([{
    firstChangedSection: 'none', sharedInputItems: 2, previousInputItems: 2, inputItems: 3,
  }]);
});
