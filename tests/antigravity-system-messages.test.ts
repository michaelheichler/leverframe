import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateText, streamText, type LanguageModel, type ModelMessage } from 'ai';
import { createAntigravityLanguageModel } from '../src/antigravity/provider.js';
import { useIsolatedTestHome } from './isolated-test-home.js';

const { resolveAntigravityAuth } = vi.hoisted(() => ({ resolveAntigravityAuth: vi.fn() }));
vi.mock('../src/antigravity/auth.js', () => ({ resolveAntigravityAuth }));

useIsolatedTestHome('leverframe-antigravity-system-messages');
afterEach(() => vi.resetAllMocks());

const reply = { response: {
  candidates: [{ content: { role: 'model', parts: [{ text: 'Answer preserved.' }] }, finishReason: 'STOP' }],
} };

const modes = [
  {
    mode: 'generateText',
    respond: () => Response.json(reply),
    send: async (model: LanguageModel, messages: ModelMessage[]) => (await generateText({
      model, allowSystemInMessages: true, system: 'Initial harness instruction.', messages,
    })).text,
  },
  {
    mode: 'streamText',
    respond: () => new Response(`data: ${JSON.stringify(reply)}\n\ndata: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    }),
    send: async (model: LanguageModel, messages: ModelMessage[]) => await streamText({
      model, allowSystemInMessages: true, system: 'Initial harness instruction.', messages,
    }).text,
  },
];

interface OutboundRequest {
  systemInstruction: { parts: Array<{ text: string }> };
  contents: Array<{ role: string; parts: Array<{ text: string }> }>;
}

function modelCapturingRequests(respond: () => Response) {
  resolveAntigravityAuth.mockResolvedValue({ accessToken: 'token-a', accountId: 'account-a', projectId: 'project-a' });
  const requests: OutboundRequest[] = [];
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
    requests.push((JSON.parse(String(init?.body)) as { request: OutboundRequest }).request);
    return respond();
  });
  const model = createAntigravityLanguageModel({ modelId: 'gemini-3.1-pro-high', expectedAccountId: 'account-a', fetchImpl });
  return { model, requests };
}

const firstTurn: ModelMessage[] = [
  { role: 'system', content: 'Second leading instruction.' },
  { role: 'user', content: 'First user turn.' },
];
const secondTurn: ModelMessage[] = [
  ...firstTurn,
  { role: 'assistant', content: 'Prior assistant response.' },
  { role: 'system', content: 'Late harness instruction.' },
  { role: 'user', content: 'Current user turn.' },
];

describe.each(modes)('Antigravity system messages for $mode', ({ respond, send }) => {
  // Principle: Mock only at the edge.
  it('keeps leading instructions as system and a late one in place as a user reminder', async () => {
    const { model, requests } = modelCapturingRequests(respond);

    const text = await send(model, secondTurn);

    expect(text).toBe('Answer preserved.');
    expect(requests.map(request => ({ instructions: request.systemInstruction.parts, contents: request.contents }))).toEqual([{
      instructions: [{ text: 'Initial harness instruction.' }, { text: 'Second leading instruction.' }],
      contents: [
        { role: 'user', parts: [{ text: 'First user turn.' }] },
        { role: 'model', parts: [{ text: 'Prior assistant response.' }] },
        { role: 'user', parts: [{ text: '<system-reminder>\nLate harness instruction.\n</system-reminder>' }] },
        { role: 'user', parts: [{ text: 'Current user turn.' }] },
      ],
    }]);
  });

  // Principle: Mock only at the edge.
  it('extends the previous request prefix when a late system message arrives', async () => {
    const { model, requests } = modelCapturingRequests(respond);

    await send(model, firstTurn);
    await send(model, secondTurn);
    const [first, second] = requests as [OutboundRequest, OutboundRequest];

    expect(second.contents.slice(0, first.contents.length)).toEqual(first.contents);
    expect(second.systemInstruction).toEqual(first.systemInstruction);
  });
});
