import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { CachedModel } from '../registry/types.js';
import { discoverAgyModels } from './catalog.js';
import { answerAgyPermission } from './permissions.js';
import { createAgyRpc } from './rpc.js';
import { AgyError, type AgyRpc } from './types.js';

const DISCOVERY_TIMEOUT_MS = 60_000;
const KILL_DELAY_MS = 3000;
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
  await run(agyCommand(), ['conversations', 'clean', '--yes', sessionId], { timeout: DISCOVERY_TIMEOUT_MS });
}

export async function fetchAgyModels(): Promise<CachedModel[]> {
  const cwd = await mkdtemp(join(tmpdir(), 'leverframe-agy-'));
  const agy = startAgyAcp({ cwd });
  const timer = setTimeout(() => agy.rpc.close(new AgyError('agy model discovery timed out.')), DISCOVERY_TIMEOUT_MS);
  try {
    return await discoverAgyModels({ rpc: agy.rpc, cwd, deleteSession: deleteAgySession });
  } finally {
    clearTimeout(timer);
    agy.stop();
    await rm(cwd, { recursive: true, force: true });
  }
}
