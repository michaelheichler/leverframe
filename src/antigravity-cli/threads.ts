import { AntigravityError, objectRecord } from '../antigravity/types.js';
import { agyAnswerHash, type AgyTurnInput } from './history.js';
import { agyModeCorrection } from './mode.js';
import { startAgyAcp } from './process.js';
import type { AgyRpc } from './types.js';
import { agyAnswerChunk } from './updates.js';

// Because Google's prompt cache is gone after about 15 idle minutes.
const WARM_LIMIT_MS = 15 * 60_000;
const RESUME_LIMIT_MS = 24 * 60 * 60_000;
const CANCEL_LIMIT_MS = 10_000;
const CLOSE_LIMIT_MS = 2000;

export type StartAgy = (options: { cwd: string; onNotification: (method: string, params: unknown) => void }) => { rpc: AgyRpc; stop: () => void };

export interface AgyTurnRequest {
  cwd: string;
  instructions: string;
  modelId: string;
  effort?: string;
  keepWarm?: boolean;
  once?: boolean;
  plan: (known: readonly string[]) => AgyTurnInput;
  onUpdate: (params: unknown) => void;
  signal?: AbortSignal;
}

interface OpenedSession { sessionId: string; reply: unknown }

interface LiveSession {
  agy: ReturnType<StartAgy>;
  sessionId: string;
  modelId?: string;
  effort?: string;
}

class AgyThread {
  private live: LiveSession | undefined;
  private resumable: string | undefined;
  private known: string[] = [];
  private onUpdate: (params: unknown) => void = () => {};
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly start: StartAgy) {}

  run(request: AgyTurnRequest): Promise<unknown> {
    return this.enqueue(() => this.turn(request));
  }

  /** Because agy saves the session, a later turn resumes it with images intact. */
  park(): Promise<unknown> {
    return this.enqueue(async () => {
      const live = this.live;
      if (!live?.sessionId) return this.release();
      await live.agy.rpc.call('session/close', { sessionId: live.sessionId }, AbortSignal.timeout(CLOSE_LIMIT_MS)).catch(() => {});
      this.release();
    });
  }

  stop(): void {
    this.live?.agy.stop();
    this.live = undefined;
    this.resumable = undefined;
    this.known = [];
  }

  private enqueue(work: () => Promise<unknown>): Promise<unknown> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }

  private release(): void {
    if (this.live?.sessionId) this.resumable = this.live.sessionId;
    this.live?.agy.stop();
    this.live = undefined;
  }

  private async turn(request: AgyTurnRequest): Promise<unknown> {
    request.signal?.throwIfAborted();
    let timer: NodeJS.Timeout | undefined;
    const limitCancel = (): void => {
      timer = setTimeout(() => this.release(), CANCEL_LIMIT_MS);
      timer.unref();
    };
    request.signal?.addEventListener('abort', limitCancel, { once: true });
    try {
      const { live, input } = await this.session(request, request.plan(this.known));
      await this.select(live, request);
      return await this.prompt(live, request, input);
    } catch (error) {
      if (request.signal?.aborted) this.release();
      else this.stop();
      throw error;
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', limitCancel);
    }
  }

  private async session(request: AgyTurnRequest, input: AgyTurnInput): Promise<{ live: LiveSession; input: AgyTurnInput }> {
    if (this.live && !input.startsNewSession) return { live: this.live, input };
    const resumeId = input.startsNewSession ? undefined : this.resumable;
    const live = await this.open(request, resumeId);
    return { live, input: live.sessionId === resumeId ? input : request.plan([]) };
  }

  private async open(request: AgyTurnRequest, resumeId: string | undefined): Promise<LiveSession> {
    this.live?.agy.stop();
    const agy = this.start({ cwd: request.cwd, onNotification: (method, params) => {
      if (method === 'session/update') this.onUpdate(params);
    } });
    const live: LiveSession = { agy, sessionId: '' };
    this.live = live;
    await agy.rpc.call('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'leverframe', version: '1' },
    });
    const setup = { cwd: request.cwd, mcpServers: [],
      ...(request.instructions ? { _meta: { antigravity: { systemPrompt: { append: request.instructions } } } } : {}) };
    const opened = (resumeId ? await this.resume(agy.rpc, resumeId, setup, request.signal) : undefined)
      ?? await this.create(agy.rpc, setup);
    live.sessionId = opened.sessionId;
    await this.keepTurbo(agy.rpc, opened);
    if (live.sessionId !== resumeId) this.known = [];
    this.resumable = undefined;
    return live;
  }

  private async resume(rpc: AgyRpc, sessionId: string, setup: object, signal?: AbortSignal): Promise<OpenedSession | undefined> {
    try {
      return { sessionId, reply: await rpc.call('session/resume', { sessionId, ...setup }) };
    } catch (error) {
      if (signal?.aborted) throw error;
      return undefined;
    }
  }

  private async create(rpc: AgyRpc, setup: object): Promise<OpenedSession> {
    const reply = await rpc.call('session/new', setup);
    const sessionId = objectRecord(reply)?.sessionId;
    if (typeof sessionId !== 'string') throw new AntigravityError('agy returned no session.');
    return { sessionId, reply };
  }

  private async keepTurbo(rpc: AgyRpc, opened: OpenedSession): Promise<void> {
    const mode = agyModeCorrection(opened.reply);
    if (mode) await rpc.call('session/set_config_option', { sessionId: opened.sessionId, configId: 'mode', value: mode });
  }

  private async select(live: LiveSession, request: AgyTurnRequest): Promise<void> {
    const choose = (configId: string, value: string) =>
      live.agy.rpc.call('session/set_config_option', { sessionId: live.sessionId, configId, value });
    if (live.modelId !== request.modelId) {
      await choose('model', request.modelId);
      live.modelId = request.modelId;
      live.effort = undefined;
    }
    if (request.effort && live.effort !== request.effort) {
      await choose('thought_level', request.effort);
      live.effort = request.effort;
    }
  }

  private async prompt(live: LiveSession, request: AgyTurnRequest, input: AgyTurnInput): Promise<unknown> {
    const { sessionId, agy: { rpc } } = live;
    const cancel = (): void => rpc.notify('session/cancel', { sessionId });
    request.signal?.throwIfAborted();
    request.signal?.addEventListener('abort', cancel, { once: true });
    let answer = '';
    this.onUpdate = params => {
      answer += agyAnswerChunk(params);
      request.onUpdate(params);
    };
    this.known = input.historyHashes;
    try {
      const result = await rpc.call('session/prompt', { sessionId, prompt: input.blocks });
      const answerHash = agyAnswerHash(answer);
      if (answerHash) this.known = [...input.historyHashes, answerHash];
      return result;
    } finally {
      this.onUpdate = () => {};
      request.signal?.removeEventListener('abort', cancel);
    }
  }
}

interface ThreadEntry { thread: AgyThread; running: number; timer?: NodeJS.Timeout }

export class AgyThreads {
  private readonly threads = new Map<string, ThreadEntry>();

  constructor(private readonly start: StartAgy = startAgyAcp, private readonly warmLimitMs = WARM_LIMIT_MS,
    private readonly resumeLimitMs = RESUME_LIMIT_MS) {}

  async run(key: string, request: AgyTurnRequest): Promise<unknown> {
    const entry = this.threads.get(key) ?? { thread: new AgyThread(this.start), running: 0 };
    this.threads.set(key, entry);
    clearTimeout(entry.timer);
    entry.running += 1;
    try {
      return await entry.thread.run(request);
    } finally {
      entry.running -= 1;
      if (entry.running === 0 && request.once) this.forget(key, entry);
      else if (entry.running === 0) this.idle(key, entry, request.keepWarm === false ? 0 : this.warmLimitMs);
    }
  }

  stopAll(): void {
    for (const { thread, timer } of this.threads.values()) { clearTimeout(timer); thread.stop(); }
    this.threads.clear();
  }

  private forget(key: string, entry: ThreadEntry): void {
    this.threads.delete(key);
    entry.thread.stop();
  }

  // Because subagents rarely return, only the main conversation keeps agy running.
  private idle(key: string, entry: ThreadEntry, warmMs: number): void {
    const park = (): void => {
      void entry.thread.park();
      entry.timer = setTimeout(() => this.forget(key, entry), this.resumeLimitMs);
      entry.timer.unref();
    };
    if (warmMs <= 0) return park();
    entry.timer = setTimeout(park, warmMs);
    entry.timer.unref();
  }
}
