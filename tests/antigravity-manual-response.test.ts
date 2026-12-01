import { afterEach, expect, it, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { needsManualAuthorization, readAuthorizationResponse } from '../src/oauth/manual-response.js';

const terminalInputs: PassThrough[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const input of terminalInputs) input.destroy();
  terminalInputs.length = 0;
});

// Principle: Prefer output based tests.
it.each(['SSH_CONNECTION', 'SSH_TTY'])('selects manual browser authorization when %s identifies an SSH session', variable => {
  vi.stubEnv('SSH_CONNECTION', undefined);
  vi.stubEnv('SSH_TTY', undefined);
  vi.stubEnv('DISPLAY', ':fixture-display');
  vi.stubEnv(variable, 'fixture-ssh-session');

  const manual = needsManualAuthorization();

  expect(manual).toBe(true);
});

// Principle: Prefer output based tests.
it('keeps local graphical sign-in in browser callback mode', () => {
  vi.stubEnv('SSH_CONNECTION', undefined);
  vi.stubEnv('SSH_TTY', undefined);
  vi.stubEnv('DISPLAY', ':fixture-display');

  const manual = needsManualAuthorization();

  expect(manual).toBe(false);
});

function terminalInput(interactive: boolean) {
  const input = Object.assign(new PassThrough(), { isTTY: interactive, isRaw: false, setRawMode: (_mode: boolean) => {} });
  terminalInputs.push(input);
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin);
  return input;
}

// Principle: Mock only at the edge.
it('rejects manual callback input without an interactive terminal', async () => {
  terminalInput(false);
  const output: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { output.push(String(chunk)); return true; });

  await expect(readAuthorizationResponse(new AbortController().signal)).rejects.toMatchObject({ statusCode: 400 });

  expect(output).toEqual([]);
});

// Principle: Mock only at the edge.
it('reads the complete pasted callback without echoing it to terminal output', async () => {
  const input = terminalInput(true);
  const output: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { output.push(String(chunk)); return true; });
  const callback = 'http://localhost:54931/oauth-callback?state=fixture-state&code=fixture-code';

  const waiting = readAuthorizationResponse(new AbortController().signal);
  input.write(callback + '\n');
  const response = await waiting;

  expect(response).toBe(callback);
  expect(output.join('')).not.toContain(callback);
});

// Principle: Mock only at the edge.
it('cancels terminal callback input when the user presses Ctrl-C', async () => {
  const input = terminalInput(true);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

  const waiting = readAuthorizationResponse(new AbortController().signal);
  input.write('\x03');

  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
});

// Principle: Mock only at the edge.
it('cancels terminal callback input when standard input reaches EOF', async () => {
  const input = terminalInput(true);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

  const waiting = readAuthorizationResponse(new AbortController().signal);
  input.end();

  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
});
