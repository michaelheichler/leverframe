import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createAgyRpc } from '../src/antigravity-cli/rpc.js';
import { AgyError } from '../src/antigravity-cli/types.js';

type RpcOptions = Omit<Parameters<typeof createAgyRpc>[0], 'input' | 'output'>;
type Connection = ReturnType<typeof connect>;

function connect(options: RpcOptions = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const rpc = createAgyRpc({ input, output, ...options });
  const written = createInterface({ input: output })[Symbol.asyncIterator]();
  return {
    rpc,
    input,
    agyReceives: async () => JSON.parse((await written.next()).value as string) as Record<string, unknown>,
    agySends: (message: object) => { input.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); },
  };
}

describe('calls to agy', () => {
  // Principle: Mock only at the edge.
  it('sends a JSON-RPC request and resolves with the result agy returns', async () => {
    const { rpc, agyReceives, agySends } = connect();

    const call = rpc.call('session/new', { cwd: '/work' });
    const request = await agyReceives();
    agySends({ id: request.id, result: { sessionId: 'session-a' } });

    expect(await call).toEqual({ sessionId: 'session-a' });
    expect(request).toEqual({ jsonrpc: '2.0', id: expect.anything(), method: 'session/new', params: { cwd: '/work' } });
  });

  // Principle: Feed input, check the return value.
  it('gives each call its own reply when agy answers out of order', async () => {
    const { rpc, agyReceives, agySends } = connect();
    const calls = Promise.all([rpc.call('first', {}), rpc.call('second', {})]);
    const first = await agyReceives();
    const second = await agyReceives();

    agySends({ id: second.id, result: 'second reply' });
    agySends({ id: first.id, result: 'first reply' });

    expect(await calls).toEqual(['first reply', 'second reply']);
  });
});

describe('reply lines from agy', () => {
  // Principle: Feed input, check the return value.
  it('reads joined replies whose total size is above the limit for one line', async () => {
    const { rpc, input, agyReceives } = connect({ maxLineBytes: 200 });
    const calls = Promise.all([rpc.call('first', {}), rpc.call('second', {})]);
    const first = await agyReceives();
    const second = await agyReceives();
    const replyLine = (id: unknown, letter: string) => `${JSON.stringify({ jsonrpc: '2.0', id, result: letter.repeat(120) })}\n`;

    input.write(replyLine(first.id, 'a') + replyLine(second.id, 'b'));

    expect(await calls).toEqual(['a'.repeat(120), 'b'.repeat(120)]);
  });

  // Principle: Feed input, check the return value.
  it('joins pieces that were cut inside a multi-byte character', async () => {
    const { rpc, input, agyReceives } = connect();
    const call = rpc.call('session/prompt', {});
    const { id } = await agyReceives();
    const reply = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id, result: 'Grüße' })}\n`);
    const insideUmlaut = reply.indexOf('ü') + 1;

    input.write(reply.subarray(0, insideUmlaut));
    await new Promise(resolve => setImmediate(resolve));
    input.write(reply.subarray(insideUmlaut));

    expect(await call).toBe('Grüße');
  });
});

describe('failed calls', () => {
  // Principle: because state checks take more lines than output checks
  it.each<{ cause: string; fail: (connection: Connection, id: unknown) => void }>([
    { cause: 'an error reply', fail: ({ agySends }, id) => agySends({ id, error: { code: -32000, message: 'Sign in first' } }) },
    { cause: 'a malformed line', fail: ({ input }) => { input.write('{not json}\n'); } },
    { cause: 'an oversized line', fail: ({ agySends }, id) => agySends({ id, result: 'x'.repeat(500) }) },
    { cause: 'an oversized line without an end', fail: ({ input }) => { input.write('x'.repeat(500)); } },
    { cause: 'the end of input', fail: ({ input }) => { input.end(); } },
    { cause: 'close', fail: ({ rpc }) => rpc.close() },
  ])('rejects a pending call with AgyError after $cause', async ({ fail }) => {
    const connection = connect({ maxLineBytes: 200 });
    const call = connection.rpc.call('session/new', {});
    const { id } = await connection.agyReceives();

    fail(connection, id);

    await expect(call).rejects.toBeInstanceOf(AgyError);
  });
});

describe('handlers that throw', () => {
  const throwing = () => { throw new Error('handler failed'); };

  // Principle: because state checks take more lines than output checks
  it.each<{ handler: string; line: string; options: RpcOptions }>([
    { handler: 'notification', line: '{"jsonrpc":"2.0","method":"session/update"}\n', options: { onNotification: throwing } },
    { handler: 'request', line: '{"jsonrpc":"2.0","id":7,"method":"session/request_permission"}\n', options: { onRequest: throwing } },
  ])('reports a failed $handler handler differently from malformed input', async ({ line, options }) => {
    const malformed = connect();
    const failing = connect(options);
    const outcomes = Promise.allSettled([malformed.rpc.call('session/new', {}), failing.rpc.call('session/new', {})]);

    malformed.input.write('{not json}\n');
    failing.input.write(line);

    const [malformedInput, handlerFailure] = (await outcomes).map(outcome => (outcome as PromiseRejectedResult).reason as unknown);
    expect([malformedInput, handlerFailure]).toEqual([expect.any(AgyError), expect.any(AgyError)]);
    expect(String(handlerFailure)).not.toBe(String(malformedInput));
  });
});

describe('call boundaries', () => {
  // Principle: Feed input, check the return value.
  it('keeps the error code of agy and fails only the call it answers', async () => {
    const { rpc, agyReceives, agySends } = connect();
    const outcomes = Promise.allSettled([rpc.call('refused', {}), rpc.call('accepted', {})]);
    const refused = await agyReceives();
    const accepted = await agyReceives();

    agySends({ id: refused.id, error: { code: -32000, message: 'Sign in first' } });
    agySends({ id: accepted.id, result: 'accepted reply' });

    expect(await outcomes).toMatchObject([
      { status: 'rejected', reason: { code: -32000 } }, { status: 'fulfilled', value: 'accepted reply' },
    ]);
  });

  // Principle: Feed input, check the return value.
  it('rejects a call made after close', async () => {
    const { rpc } = connect();
    rpc.close();

    const call = rpc.call('session/new', {});

    await expect(call).rejects.toBeInstanceOf(AgyError);
  });
});

describe('aborted calls', () => {
  // Principle: Feed input, check the return value.
  it('rejects the aborted call and still answers the other one', async () => {
    const { rpc, agyReceives, agySends } = connect();
    const controller = new AbortController();
    const outcomes = Promise.allSettled([rpc.call('cancelled', {}, controller.signal), rpc.call('kept', {})]);
    const cancelled = await agyReceives();
    const kept = await agyReceives();

    controller.abort();
    agySends({ id: cancelled.id, result: 'late reply' });
    agySends({ id: kept.id, result: 'kept reply' });

    expect(await outcomes).toMatchObject([{ status: 'rejected' }, { status: 'fulfilled', value: 'kept reply' }]);
  });

  // Principle: Feed input, check the return value.
  it('rejects a call whose signal is already aborted', async () => {
    const { rpc } = connect();

    const call = rpc.call('session/new', {}, AbortSignal.abort());

    await expect(call).rejects.toBeDefined();
  });
});

describe('notifications', () => {
  // Principle: Mock only at the edge.
  it('sends a notification without an id', async () => {
    const { rpc, agyReceives } = connect();

    rpc.notify('session/cancel', { sessionId: 'session-a' });

    expect(await agyReceives()).toEqual({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 'session-a' } });
  });

  // Principle: Feed input, check the return value.
  it('passes a notification from agy to the listener', async () => {
    const received = new Promise(resolve => {
      const { agySends } = connect({ onNotification: (method, params) => resolve({ method, params }) });
      agySends({ method: 'session/update', params: { text: 'hello' } });
    });

    expect(await received).toEqual({ method: 'session/update', params: { text: 'hello' } });
  });
});

describe('requests from agy', () => {
  // Principle: Mock only at the edge.
  it('returns the handler answer as the result', async () => {
    const { agyReceives, agySends } = connect({ onRequest: (method, params) => ({ method, params }) });

    agySends({ id: 'agy-7', method: 'session/request_permission', params: { tool: 'shell' } });

    expect(await agyReceives()).toEqual({
      jsonrpc: '2.0', id: 'agy-7', result: { method: 'session/request_permission', params: { tool: 'shell' } },
    });
  });

  // Principle: because a test that fails on every refactor trains the team to ignore failures
  it.each<{ handler: string; options: RpcOptions }>([
    { handler: 'no handler', options: {} },
    { handler: 'a handler that returns undefined', options: { onRequest: () => undefined } },
  ])('answers method not found with $handler', async ({ options }) => {
    const { agyReceives, agySends } = connect(options);

    agySends({ id: 0, method: 'fs/read_text_file', params: {} });

    expect(await agyReceives()).toEqual({
      jsonrpc: '2.0', id: 0, error: { code: -32601, message: expect.any(String) },
    });
  });
});
