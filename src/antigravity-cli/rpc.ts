import type { Readable, Writable } from 'node:stream';
import { objectRecord } from '../antigravity/types.js';
import { AgyError, type AgyRpc } from './types.js';

const DEFAULT_MAX_LINE_BYTES = 32 * 1024 * 1024;
const METHOD_NOT_FOUND = -32601;

interface AgyRpcOptions {
  input: Readable;
  output: Writable;
  onNotification?: (method: string, params: unknown) => void;
  onRequest?: (method: string, params: unknown) => unknown;
  maxLineBytes?: number;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

function parseMessage(line: string): Record<string, unknown> {
  let message: Record<string, unknown> | undefined;
  try { message = objectRecord(JSON.parse(line)); } catch { message = undefined; }
  if (!message) throw new AgyError('agy sent an invalid message.');
  return message;
}

class LineBuffer {
  private chunks: Buffer[] = [];
  private size = 0;

  constructor(private readonly maxBytes: number) {}

  push(data: Buffer): string[] {
    const lines: string[] = [];
    let rest = data;
    for (let end = rest.indexOf(0x0a); end >= 0; end = rest.indexOf(0x0a)) {
      this.append(rest.subarray(0, end));
      lines.push(Buffer.concat(this.chunks).toString('utf8').trim());
      this.chunks = [];
      this.size = 0;
      rest = rest.subarray(end + 1);
    }
    this.append(rest);
    return lines.filter(Boolean);
  }

  private append(piece: Buffer): void {
    this.size += piece.length;
    if (this.size > this.maxBytes) throw new AgyError('agy sent a message above the size limit.');
    if (piece.length) this.chunks.push(piece);
  }
}

class AgyConnection implements AgyRpc {
  private readonly pending = new Map<number, PendingCall>();
  private readonly lines: LineBuffer;
  private nextId = 1;
  private closed: Error | undefined;

  constructor(private readonly options: AgyRpcOptions) {
    this.lines = new LineBuffer(options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES);
    options.input.on('data', (data: Buffer | string) => this.read(Buffer.from(data)));
    options.input.once('end', () => this.close(new AgyError('agy closed the connection.')));
    options.input.once('error', () => this.close(new AgyError('The connection to agy failed.')));
    options.output.on('error', () => this.close(new AgyError('The connection to agy failed.')));
  }

  call(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed);
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const abort = (): void => { this.pending.delete(id); reject(signal?.reason); };
      const release = (): void => signal?.removeEventListener('abort', abort);
      signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(id, {
        resolve: value => { release(); resolve(value); },
        reject: error => { release(); reject(error); },
      });
      this.send({ id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.send({ method, params });
  }

  close(error: Error = new AgyError('The connection to agy is closed.')): void {
    if (this.closed) return;
    this.closed = error;
    for (const call of this.pending.values()) call.reject(error);
    this.pending.clear();
  }

  private send(message: Record<string, unknown>): void {
    if (!this.closed) this.options.output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  private read(data: Buffer): void {
    if (this.closed) return;
    try {
      for (const line of this.lines.push(data)) this.receive(line);
    } catch (error) {
      this.close(error instanceof AgyError ? error : new AgyError('Leverframe could not handle a message from agy.'));
    }
  }

  private receive(line: string): void {
    const message = parseMessage(line);
    const { id, method, params } = message;
    if (typeof method !== 'string') return this.settle(id, message);
    if (id === undefined) return this.options.onNotification?.(method, params);
    const result = this.options.onRequest?.(method, params);
    this.send(result === undefined ? { id, error: { code: METHOD_NOT_FOUND, message: 'Method not found' } } : { id, result });
  }

  private settle(id: unknown, message: Record<string, unknown>): void {
    if (typeof id !== 'number') return;
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    const error = objectRecord(message.error);
    if (!error) return call.resolve(message.result);
    call.reject(new AgyError(typeof error.message === 'string' ? error.message : 'agy rejected the request.',
      typeof error.code === 'number' ? error.code : undefined));
  }
}

export function createAgyRpc(options: AgyRpcOptions): AgyRpc {
  return new AgyConnection(options);
}
