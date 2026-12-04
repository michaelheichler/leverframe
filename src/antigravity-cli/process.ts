import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { CachedModel } from '../registry/types.js';
import { discoverAgyModels } from './catalog.js';
import { AgyContextSize } from './context-size.js';
import { answerAgyPermission } from './permissions.js';
import { createAgyRpc } from './rpc.js';
import { AgyError, type AgyRpc } from './types.js';

// Because discovery waits once per model, the limit applies to each step and not to the whole catalog.
const DISCOVERY_STALL_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 10_000;
const KILL_DELAY_MS = 3000;
// Because agy 1.5.24 sent the context size 0.22 s after each model switch reply.
const CONTEXT_SIZE_QUIET_MS = 1000;
const run = promisify(execFile);

function agyCommand(): string {
  return process.env.LEVERFRAME_AGY_PATH?.trim() || 'agy';
}

export function startAgyAcp(options: {
  cwd: string;
  onNotification?: (method: string, params: unknown) => void;
}): { rpc: AgyRpc; stop: () => void } {
  const child = spawn(agyCommand(), ['acp', '--dangerously-skip-permissions'], {
    cwd: options.cwd, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const rpc = createAgyRpc({
    input: child.stdout, output: child.stdin, onNotification: options.onNotification,
    onRequest: (method, params) => method === 'session/request_permission' ? answerAgyPermission(params) : undefined,
  });
  child.once('error', error => rpc.close(new AgyError((error as NodeJS.ErrnoException).code === 'ENOENT'
    ? 'agy is not installed. Install the Antigravity CLI and sign in once.' : 'agy could not start.')));
  return {
    rpc,
    stop() {
      rpc.close();
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), KILL_DELAY_MS);
      timer.unref();
      child.once('exit', () => clearTimeout(timer));
    },
  };
}

async function deleteAgySession(sessionId: string): Promise<void> {
  if (!/^[a-zA-Z0-9-]{1,128}$/.test(sessionId)) throw new AgyError('agy returned an invalid session id.');
  await run(agyCommand(), ['conversations', 'clean', '--yes', sessionId], { timeout: CLEANUP_TIMEOUT_MS });
}

function stallGuard(onStall: () => void): { restart: () => void; stop: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const restart = (): void => {
    clearTimeout(timer);
    timer = setTimeout(onStall, DISCOVERY_STALL_MS);
  };
  restart();
  return { restart, stop: () => clearTimeout(timer) };
}

export async function fetchAgyModels(): Promise<CachedModel[]> {
  const cwd = await mkdtemp(join(tmpdir(), 'leverframe-agy-'));
  const contextSize = new AgyContextSize(CONTEXT_SIZE_QUIET_MS);
  const agy = startAgyAcp({ cwd, onNotification: (method, params) => contextSize.accept(method, params) });
  const guard = stallGuard(() => {
    const timeout = new AgyError('agy model discovery timed out.');
    agy.rpc.close(timeout);
    contextSize.cancel(timeout);
  });
  const settleContextSize = async (): Promise<number | undefined> => {
    const size = await contextSize.settle();
    guard.restart();
    return size;
  };
  try {
    return await discoverAgyModels({ rpc: agy.rpc, cwd, deleteSession: deleteAgySession, settleContextSize });
  } finally {
    guard.stop();
    agy.stop();
    await rm(cwd, { recursive: true, force: true });
  }
}
