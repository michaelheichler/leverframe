import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';
import { receiveAntigravityCode } from '../src/oauth/antigravity-callback.js';
import { runAntigravityOAuthFlow } from '../src/oauth/antigravity.js';

const callbackPort = 54931;
const redirectUri = `http://localhost:${callbackPort}/oauth-callback`;
const state = 'fixture-login-state';

function callbackUrl(fields: Record<string, string> = {}) {
  const url = new URL(redirectUri);
  url.search = new URLSearchParams({ state, code: 'fixture-code', ...fields }).toString();
  return url.href;
}

function manualOptions(response: string) {
  return {
    state, port: callbackPort, timeoutMs: 50, openAuthorization: () => {},
    readAuthorizationResponse: async (_signal: AbortSignal) => response,
  };
}

async function occupiedCallbackPort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture callback port unavailable');
  return { port: address.port, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

// Principle: Use real instances of managed dependencies.
it('accepts a pasted callback while another process owns the callback port', async () => {
  const occupied = await occupiedCallbackPort();
  const opened: string[] = [];
  const readerSignals: AbortSignal[] = [];
  const callback = new URL(`http://localhost:${occupied.port}/oauth-callback`);
  callback.search = new URLSearchParams({ state, code: 'fixture-code' }).toString();
  const options = {
    state, port: occupied.port, timeoutMs: 100,
    openAuthorization: (uri: string) => { opened.push(uri); },
    readAuthorizationResponse: async (signal: AbortSignal) => { readerSignals.push(signal); return callback.href; },
  };

  try {
    const result = await receiveAntigravityCode(options);

    expect(result).toEqual({ code: 'fixture-code', redirectUri: `http://localhost:${occupied.port}/oauth-callback` });
    expect(opened).toEqual([result.redirectUri]);
    expect(readerSignals).toHaveLength(1);
    expect(readerSignals[0]).toBeInstanceOf(AbortSignal);
  } finally { await occupied.close(); }
});

// Principle: Prefer output based tests.
it.each([
  ['wrong state', callbackUrl({ state: 'foreign-state' })],
  ['foreign host', callbackUrl().replace('localhost', 'example.test')],
  ['foreign port', callbackUrl().replace(`:${callbackPort}`, ':54932')],
  ['foreign scheme', callbackUrl().replace('http:', 'https:')],
  ['wrong path', callbackUrl().replace('/oauth-callback', '/other-callback')],
  ['duplicate state', callbackUrl() + '&state=' + state],
  ['duplicate code', callbackUrl() + '&code=second-code'],
  ['missing state', `${redirectUri}?code=fixture-code`],
  ['missing code', `${redirectUri}?state=${state}`],
  ['credentials', callbackUrl().replace('http://', 'http://user:password@')],
  ['fragment', callbackUrl() + '#fragment'],
  ['oversized URL', callbackUrl() + '&extra=' + 'x'.repeat(20_000)],
  ['oversized code', callbackUrl({ code: 'x'.repeat(4097) })],
])('rejects a pasted callback with %s', async (_label, response) => {
  await expect(receiveAntigravityCode(manualOptions(response))).rejects.toMatchObject({ statusCode: 400 });
});

// Principle: Prefer output based tests.
it('rejects a pasted provider denial even when it also contains a code', async () => {
  await expect(receiveAntigravityCode(manualOptions(callbackUrl({ error: 'access_denied' }))))
    .rejects.toMatchObject({ statusCode: 401 });
});

// Principle: Prefer output based tests.
it('stops a manual callback reader that ignores cancellation', async () => {
  const controller = new AbortController();
  const signals: AbortSignal[] = [];
  const options = {
    ...manualOptions(callbackUrl()), signal: controller.signal, timeoutMs: 1000,
    readAuthorizationResponse: (signal: AbortSignal) => {
      signals.push(signal);
      controller.abort();
      return new Promise<string>(() => {});
    },
  };

  await expect(receiveAntigravityCode(options)).rejects.toMatchObject({ statusCode: 408 });

  expect(signals).toHaveLength(1);
  expect(signals[0]?.aborted).toBe(true);
});

// Principle: Prefer output based tests.
it('enforces the login deadline when the manual reader never settles', async () => {
  const signals: AbortSignal[] = [];
  const options = {
    ...manualOptions(callbackUrl()), timeoutMs: 25,
    readAuthorizationResponse: (signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<string>(() => {});
    },
  };

  await expect(receiveAntigravityCode(options)).rejects.toMatchObject({ statusCode: 408 });

  expect(signals).toHaveLength(1);
  expect(signals[0]?.aborted).toBe(true);
});

function tokenExchangeFixture(requests: Request[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    const url = new URL(request.url);
    if (url.pathname === '/token') return Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 });
    if (url.pathname === '/oauth2/v1/userinfo') return Response.json({ id: 'fixture-account' });
    if (url.pathname.endsWith(':loadCodeAssist')) return Response.json({ cloudaicompanionProject: 'fixture-project' });
    throw new Error('Unexpected fixture request');
  };
}

// Principle: Mock only at the edge.
it('exchanges the pasted code with the original redirect URI and matching PKCE verifier', async () => {
  const requests: Request[] = [];
  let authorization = new URL('http://fixture.invalid');
  const options = {
    callbackPort, timeoutMs: 100, fetchImpl: tokenExchangeFixture(requests),
    openBrowser: (url: string) => { authorization = new URL(url); },
    readAuthorizationResponse: async (_signal: AbortSignal) => {
      const callback = new URL(authorization.searchParams.get('redirect_uri')!);
      callback.search = new URLSearchParams({ state: authorization.searchParams.get('state')!, code: 'fixture-code' }).toString();
      return callback.href;
    },
  };

  const credential = await runAntigravityOAuthFlow(options);

  expect(credential).toMatchObject({ type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', accountId: 'fixture-account', providerData: { projectId: 'fixture-project' } });
  expect(requests.map(request => request.url)).toEqual([
    'https://oauth2.googleapis.com/token', 'https://www.googleapis.com/oauth2/v1/userinfo?alt=json',
    'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
  ]);
  const fields = new URLSearchParams(await requests[0]!.text());
  expect(fields.get('grant_type')).toBe('authorization_code');
  expect(fields.get('code')).toBe('fixture-code');
  expect(fields.get('redirect_uri')).toBe(redirectUri);
  expect(authorization.searchParams.get('redirect_uri')).toBe(redirectUri);
  expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
  expect(createHash('sha256').update(fields.get('code_verifier')!).digest('base64url')).toBe(authorization.searchParams.get('code_challenge'));
  expect(requests[1]?.headers.get('authorization')).toBe('Bearer fixture-access');
  expect(requests[2]?.headers.get('authorization')).toBe('Bearer fixture-access');
});
