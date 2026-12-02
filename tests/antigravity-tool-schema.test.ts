import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generateText, jsonSchema, streamText, tool, type LanguageModel } from 'ai';
import { createAntigravityLanguageModel } from '../src/antigravity/provider.js';
import { buildAntigravityEnvelope } from '../src/antigravity/envelope.js';

const { resolveAntigravityAuth } = vi.hoisted(() => ({ resolveAntigravityAuth: vi.fn() }));
vi.mock('../src/antigravity/auth.js', () => ({ resolveAntigravityAuth }));

beforeEach(() => {
  resolveAntigravityAuth.mockResolvedValue({
    accessToken: 'fixture-access', accountId: 'fixture-account', projectId: 'fixture-project',
  });
});
afterEach(() => vi.resetAllMocks());

type Declaration = { name: string; parameters?: Record<string, unknown>; parametersJsonSchema?: Record<string, unknown> };
type Envelope = { request: { tools: Array<{ functionDeclarations: Declaration[] }> } };

function rejectsProtobufEnum(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') return false;
  if (Array.isArray(schema)) return schema.some(rejectsProtobufEnum);
  const record = schema as Record<string, unknown>;
  return Array.isArray(record.enum) && record.enum.some(value => typeof value !== 'string')
    || Object.values(record).some(rejectsProtobufEnum);
}

function schemaAwareUpstream(calls: Envelope[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const envelope = await request.json() as Envelope;
    calls.push(envelope);
    const invalid = envelope.request.tools.flatMap(tool => tool.functionDeclarations)
      .some(declaration => rejectsProtobufEnum(declaration.parameters));
    if (invalid) return Response.json({ error: { code: 400, status: 'INVALID_ARGUMENT' } }, { status: 400 });
    const payload = { response: {
      candidates: [{ content: { role: 'model', parts: [{ text: 'Schema accepted.' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 3, totalTokenCount: 23 },
    } };
    return request.url.includes('streamGenerateContent')
      ? new Response(`data: ${JSON.stringify(payload)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      : Response.json(payload);
  };
}

function enumSchema(values: Array<string | number | boolean>) {
  return { type: 'object' as const, properties: { value: { enum: values } }, required: ['value'] };
}

async function runToolRequest(model: LanguageModel, schema: ReturnType<typeof enumSchema>, streaming: boolean) {
  const options = {
    model, prompt: 'Choose a fixture value.', maxRetries: 0,
    tools: { choose: tool({ inputSchema: jsonSchema(schema) }) },
  };
  return streaming ? await streamText(options).text : (await generateText(options)).text;
}

// Principle: Mock only at the edge.
it.each([
  { label: 'integer', values: [1, 2, 3, 4], streaming: false },
  { label: 'boolean', values: [true, false], streaming: false },
  { label: 'mixed', values: [1, true, 'fixture'], streaming: false },
  { label: 'integer', values: [1, 2, 3, 4], streaming: true },
  { label: 'boolean', values: [true, false], streaming: true },
  { label: 'mixed', values: [1, true, 'fixture'], streaming: true },
])('preserves $label enum types in subscription JSON Schema with streaming=$streaming', async ({ values, streaming }) => {
  const schema = enumSchema(values);
  const original = structuredClone(schema);
  const calls: Envelope[] = [];
  const model = createAntigravityLanguageModel({
    modelId: 'gemini-fixture-model', expectedAccountId: 'fixture-account', fetchImpl: schemaAwareUpstream(calls),
  });

  const answer = await runToolRequest(model, schema, streaming);

  expect(answer).toBe('Schema accepted.');
  expect(calls).toHaveLength(1);
  expect(calls[0]?.request.tools[0]?.functionDeclarations).toEqual([
    expect.objectContaining({ name: 'choose', parametersJsonSchema: expect.objectContaining({ properties: { value: { enum: values } } }) }),
  ]);
  expect(calls[0]?.request.tools[0]?.functionDeclarations[0]).not.toHaveProperty('parameters');
  expect(schema).toEqual(original);
  expect(resolveAntigravityAuth.mock.calls).toEqual([['fixture-account', { registryAccountId: undefined }]]);
});

function envelopeFor(request: Record<string, unknown>) {
  return buildAntigravityEnvelope({ modelId: 'gemini-fixture-model', projectId: 'fixture-project', sessionId: 'fixture-session', request });
}

// Principle: Prefer output based tests.
it('moves only declaration schemas and preserves user properties named parameters', () => {
  const schema = {
    type: 'object', properties: {
      parameters: { type: 'integer', enum: [1, 2] },
      nested: { type: 'object', properties: { parameters: { type: 'boolean', enum: [true, false] } } },
    },
  };
  const request = {
    contents: [{ role: 'model', parts: [{ functionCall: { name: 'inspect', args: { parameters: { level: 2 } } } }] }],
    tools: [{ functionDeclarations: [{ name: 'inspect', parameters: schema }] }],
  };
  const original = structuredClone(request);

  const envelope = envelopeFor(request) as unknown as Envelope;

  expect(envelope.request.tools[0]?.functionDeclarations[0]).toEqual({ name: 'inspect', parametersJsonSchema: schema });
  expect(envelope.request).toMatchObject({ contents: original.contents });
  expect(request).toEqual(original);
});

// Principle: Prefer output based tests.
it.each([false, true])('keeps an existing JSON Schema unchanged when legacy parameters are also present=%s', includeLegacy => {
  const schema = { type: 'object', properties: { value: { type: 'integer', enum: [1, 2] } } };
  const declaration = {
    name: 'inspect', parametersJsonSchema: schema,
    ...(includeLegacy ? { parameters: { type: 'object', properties: { obsolete: { type: 'string' } } } } : {}),
  };
  const request = { tools: [{ functionDeclarations: [declaration] }] };
  const original = structuredClone(request);

  const envelope = envelopeFor(request) as unknown as Envelope;

  expect(envelope.request.tools[0]?.functionDeclarations[0]).toEqual({ name: 'inspect', parametersJsonSchema: schema });
  expect(request).toEqual(original);
});

// Principle: Mock only at the edge.
it('restores a nullable integer enum after the Google SDK converts it to OpenAPI', async () => {
  const schema = {
    type: 'object' as const, required: ['value'],
    properties: { value: { anyOf: [{ type: 'integer' as const, enum: [1, 2] }, { type: 'null' as const }] } },
  };
  const original = structuredClone(schema);
  const calls: Envelope[] = [];
  const model = createAntigravityLanguageModel({
    modelId: 'gemini-fixture-model', expectedAccountId: 'fixture-account', fetchImpl: schemaAwareUpstream(calls),
  });

  const answer = await generateText({ model, prompt: 'Choose a nullable value.', maxRetries: 0, tools: { choose: tool({ inputSchema: jsonSchema(schema) }) } });

  expect(answer.text).toBe('Schema accepted.');
  expect(calls).toHaveLength(1);
  expect(calls[0]?.request.tools[0]?.functionDeclarations[0]?.parametersJsonSchema).toMatchObject({
    properties: { value: { anyOf: [{ type: 'integer', enum: [1, 2] }, { type: 'null' }] } },
  });
  expect(schema).toEqual(original);
  expect(resolveAntigravityAuth.mock.calls).toEqual([['fixture-account', { registryAccountId: undefined }]]);
});

// Principle: Prefer output based tests.
it('keeps a nonnullable schema from accepting null', () => {
  const schema = { type: 'integer', enum: [1, 2], nullable: false };
  const request = { tools: [{ functionDeclarations: [{ name: 'choose', parameters: schema }] }] };
  const original = structuredClone(request);

  const envelope = envelopeFor(request) as unknown as Envelope;

  expect(envelope.request.tools[0]?.functionDeclarations[0]?.parametersJsonSchema).toMatchObject({ type: 'integer', enum: [1, 2] });
  expect(envelope.request.tools[0]?.functionDeclarations[0]?.parametersJsonSchema).not.toHaveProperty('anyOf');
  expect(request).toEqual(original);
});

// Principle: Prefer output based tests.
it.each(['anyOf', 'allOf', 'oneOf'])('restores nullable semantics inside the schema composition %s', keyword => {
  const schema = { [keyword]: [{ type: 'integer', nullable: true }] };
  const request = { tools: [{ functionDeclarations: [{ name: 'choose', parameters: schema }] }] };
  const original = structuredClone(request);

  const envelope = envelopeFor(request) as unknown as Envelope;

  expect(envelope.request.tools[0]?.functionDeclarations[0]?.parametersJsonSchema).toEqual({
    [keyword]: [{ anyOf: [{ type: 'integer' }, { type: 'null' }] }],
  });
  expect(request).toEqual(original);
});

// Principle: Prefer output based tests.
it('preserves literal data and the nullable property name while converting nested schema nodes', () => {
  const literal = { nullable: true, properties: { nested: { nullable: true } } };
  const schema = {
    type: 'object', default: literal, examples: [literal], enum: [literal],
    properties: { nullable: { type: 'string' }, values: { type: 'array', items: { type: 'integer', nullable: true } } },
  };
  const request = { tools: [{ functionDeclarations: [{ name: 'choose', parameters: schema }] }] };
  const original = structuredClone(request);

  const envelope = envelopeFor(request) as unknown as Envelope;

  expect(envelope.request.tools[0]?.functionDeclarations[0]?.parametersJsonSchema).toEqual({
    type: 'object', default: literal, examples: [literal], enum: [literal],
    properties: { nullable: { type: 'string' }, values: { type: 'array', items: { anyOf: [{ type: 'integer' }, { type: 'null' }] } } },
  });
  expect(request).toEqual(original);
});

// Principle: Prefer output based tests.
it('restores nullable schemas in named definitions and dictionary values', () => {
  const schema = {
    type: 'object', $defs: { option: { type: 'integer', nullable: true } },
    additionalProperties: { type: 'string', nullable: true },
  };
  const request = { tools: [{ functionDeclarations: [{ name: 'choose', parameters: schema }] }] };
  const original = structuredClone(request);

  const envelope = envelopeFor(request) as unknown as Envelope;

  expect(envelope.request.tools[0]?.functionDeclarations[0]?.parametersJsonSchema).toEqual({
    type: 'object', $defs: { option: { anyOf: [{ type: 'integer' }, { type: 'null' }] } },
    additionalProperties: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  });
  expect(request).toEqual(original);
});

// Principle: Prefer output based tests.
it('leaves a caller-provided JSON Schema outside legacy dialect conversion', () => {
  const schema = { type: 'object', properties: { value: { type: 'integer', nullable: true } } };
  const request = { tools: [{ functionDeclarations: [{ name: 'choose', parametersJsonSchema: schema }] }] };
  const original = structuredClone(request);

  const envelope = envelopeFor(request) as unknown as Envelope;

  expect(envelope.request.tools[0]?.functionDeclarations[0]?.parametersJsonSchema).toEqual(schema);
  expect(request).toEqual(original);
});
