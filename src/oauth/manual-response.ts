import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { AntigravityError } from '../antigravity/types.js';

export function needsManualAuthorization(): boolean {
  return Boolean(process.env['SSH_CONNECTION'] || process.env['SSH_TTY']
    || (process.platform === 'linux' && !process.env['DISPLAY'] && !process.env['WAYLAND_DISPLAY']));
}

export async function readAuthorizationResponse(signal: AbortSignal): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new AntigravityError('SSH sign-in needs an interactive terminal. Reconnect with ssh -t and retry.', 400);
  }
  signal.throwIfAborted();
  const cancelled = new AbortController();
  const output = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const input = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  input.on('SIGINT', () => cancelled.abort());
  input.on('close', () => cancelled.abort());
  process.stdout.write('After approval, the browser may fail to open localhost. Copy its full address.\nAdd callback URL (hidden): ');
  try {
    return await input.question('', { signal: AbortSignal.any([signal, cancelled.signal]) });
  } finally {
    input.close();
    output.destroy();
    process.stdout.write('\n');
  }
}
