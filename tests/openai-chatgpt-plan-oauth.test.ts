import { afterEach, expect, it, vi } from 'vitest';
import {
  extractChatGptAccountId,
  parseChatGptPlanCredential,
  refreshChatGptPlanCredential,
  runChatGptPlanDeviceCodeFlow,
} from '../src/oauth/chatgpt-codex-login.js';
import { CODEX_CLIENT_ID, planCredential, retiredSignInCredential } from './fixtures/chatgpt-plan-credential.js';

const issuer = 'https://auth.openai.com';

afterEach(() => {
  vi.unstubAllGlobals();
});

function token(claims: Record<string, unknown>): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return [part({ alg: 'none' }), part(claims), 'signature'].join('.');
}

function fakeOpenAi(pollStatuses: number[], tokens: Record<string, unknown>) {
  const polls = [...pollStatuses];
  const openAi = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    switch (String(url)) {
      case issuer + '/api/accounts/deviceauth/usercode':
        return Response.json({ device_auth_id: 'device-fixture', user_code: 'ABCD-1234', interval: '2', expires_in: 600 });
      case issuer + '/api/accounts/deviceauth/token': {
        const status = polls.shift() ?? 200;
        return status === 200
          ? Response.json({ authorization_code: 'grant-code', code_verifier: 'grant-verifier' })
          : new Response(null, { status });
      }
      case issuer + '/oauth/token':
        return Response.json(tokens);
      default:
        throw new Error('Unexpected request ' + String(url));
    }
  });
  vi.stubGlobal('fetch', openAi);
  return openAi;
}

function requestBodies(openAi: ReturnType<typeof fakeOpenAi>) {
  return openAi.mock.calls.map(([url, init]) => [String(url), String(init?.body)]);
}

it('signs in through the Codex device code and stores the ChatGPT account from the token claims', async () => {
  const idToken = token({ 'https://api.openai.com/auth': { chatgpt_account_id: 'chatgpt-account-claims' } });
  const openAi = fakeOpenAi([403, 404], {
    access_token: 'device-access', refresh_token: 'device-refresh', id_token: idToken, expires_in: 3600,
  });
  const shown = vi.fn();
  const sleep = vi.fn(async (_ms: number) => {});

  const credential = await runChatGptPlanDeviceCodeFlow(shown, { sleep, now: () => 1_000 });

  expect(shown.mock.calls).toEqual([[{ url: issuer + '/codex/device', userCode: 'ABCD-1234' }]]);
  expect(sleep.mock.calls).toEqual([[5_000], [5_000]]);
  expect(requestBodies(openAi)).toEqual([
    [issuer + '/api/accounts/deviceauth/usercode', JSON.stringify({ client_id: CODEX_CLIENT_ID })],
    [issuer + '/api/accounts/deviceauth/token', JSON.stringify({ device_auth_id: 'device-fixture', user_code: 'ABCD-1234' })],
    [issuer + '/api/accounts/deviceauth/token', JSON.stringify({ device_auth_id: 'device-fixture', user_code: 'ABCD-1234' })],
    [issuer + '/api/accounts/deviceauth/token', JSON.stringify({ device_auth_id: 'device-fixture', user_code: 'ABCD-1234' })],
    [issuer + '/oauth/token', new URLSearchParams({
      grant_type: 'authorization_code', code: 'grant-code', redirect_uri: issuer + '/deviceauth/callback',
      client_id: CODEX_CLIENT_ID, code_verifier: 'grant-verifier',
    }).toString()],
  ]);
  expect(credential).toMatchObject({
    type: 'oauth', access: 'device-access', refresh: 'device-refresh',
    accountId: 'chatgpt-account-claims', providerData: { clientId: CODEX_CLIENT_ID },
  });
  expect(parseChatGptPlanCredential(JSON.stringify(credential))).toEqual(credential);
});

it('stops polling and skips the token exchange when authorization fails', async () => {
  const openAi = fakeOpenAi([500], { access_token: 'unused' });

  await expect(runChatGptPlanDeviceCodeFlow(() => {}, { sleep: async () => {}, now: () => 1_000 }))
    .rejects.toThrow('ChatGPT device authorization failed (500)');

  expect(openAi.mock.calls.map(([url]) => String(url))).not.toContain(issuer + '/oauth/token');
});

it('gives up when the device code expires before the user approves it', async () => {
  let clock = 0;
  const openAi = fakeOpenAi(Array(1_000).fill(403), { access_token: 'unused' });

  await expect(runChatGptPlanDeviceCodeFlow(() => {}, {
    now: () => clock,
    sleep: async ms => { clock += ms; },
  })).rejects.toThrow('ChatGPT device authorization timed out');

  expect(clock).toBe(600_000);
  expect(openAi.mock.calls.map(([url]) => String(url))).not.toContain(issuer + '/oauth/token');
});

it.each([
  { label: 'the top-level claim', claims: { chatgpt_account_id: 'account-top' }, expected: 'account-top' },
  { label: 'the OpenAI auth claim', claims: { 'https://api.openai.com/auth': { chatgpt_account_id: 'account-auth' } }, expected: 'account-auth' },
  { label: 'an organization list without an account claim', claims: { organizations: [{ id: 'org-first' }] }, expected: undefined },
  { label: 'no account claim', claims: { sub: 'user' }, expected: undefined },
])('reads the ChatGPT account from $label', ({ claims, expected }) => {
  expect(extractChatGptAccountId({ access_token: token(claims) })).toBe(expected);
});

it('prefers the identity token account over the access token account', () => {
  expect(extractChatGptAccountId({
    id_token: token({ chatgpt_account_id: 'from-identity' }),
    access_token: token({ chatgpt_account_id: 'from-access' }),
  })).toBe('from-identity');
});

it('refreshes with the Codex client and keeps the stored refresh token and account when the response omits them', async () => {
  const refresh = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    Response.json({ access_token: 'renewed-access', expires_in: 3600 }));
  vi.stubGlobal('fetch', refresh);

  const renewed = await refreshChatGptPlanCredential(planCredential('old-access', 'kept', { refresh: 'old-refresh' }));

  expect(refresh.mock.calls.map(([url, init]) => [String(url), String(init?.body)])).toEqual([[
    issuer + '/oauth/token',
    new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'old-refresh', client_id: CODEX_CLIENT_ID }).toString(),
  ]]);
  expect(renewed).toMatchObject({
    access: 'renewed-access', refresh: 'old-refresh', accountId: 'chatgpt-account-kept', providerData: { clientId: CODEX_CLIENT_ID },
  });
});

it('takes a rotated refresh token and a new account claim from the refresh response', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    access_token: token({ chatgpt_account_id: 'account-switched' }), refresh_token: 'rotated-refresh', expires_in: 3600,
  })));

  const renewed = await refreshChatGptPlanCredential(planCredential('old-access', 'previous'));

  expect(renewed).toMatchObject({ refresh: 'rotated-refresh', accountId: 'account-switched' });
});

it('refuses to refresh a retired Sign in with ChatGPT credential without contacting OpenAI', async () => {
  const openAi = vi.fn();
  vi.stubGlobal('fetch', openAi);

  await expect(refreshChatGptPlanCredential(retiredSignInCredential('retired-access', 'old')))
    .rejects.toThrow(/retired sign-in/);

  expect(openAi).not.toHaveBeenCalled();
});

it.each([
  { label: 'a retired Sign in with ChatGPT credential', raw: JSON.stringify(retiredSignInCredential('a', 'b')) },
  { label: 'a Codex credential without a refresh token', raw: JSON.stringify(planCredential('a', 'b', { refresh: '' })) },
  { label: 'a raw key', raw: 'raw-key' },
  { label: 'a credential that never expires', raw: JSON.stringify(planCredential('a', 'b')).replace(/"expires":\d+/, '"expires":1e999') },
  { label: 'a credential with an expiry below every date', raw: JSON.stringify(planCredential('a', 'b')).replace(/"expires":\d+/, '"expires":-1e999') },
])('does not accept $label as a ChatGPT plan credential', ({ raw }) => {
  expect(parseChatGptPlanCredential(raw)).toBeNull();
});
