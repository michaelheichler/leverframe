import { VERSION } from '../constants.js';
import { OAUTH_REQUEST_TIMEOUT_MS, withAbortTimeout } from './fetch-timeout.js';
import { positiveSecondsToMs, sleepMs } from './pkce.js';
import { postOAuthRefresh } from './refresh-http.js';
import { parseStoredOAuthCredential, tokensToStoredCredential, type OAuthTokenResponse, type StoredOAuthCredential } from './types.js';

export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const ISSUER = 'https://auth.openai.com';
const POLL_SAFETY_MARGIN_MS = 3_000;
const DEVICE_CODE_DEFAULT_EXPIRES_MS = 5 * 60 * 1000;
const JSON_HEADERS = { 'Content-Type': 'application/json', 'User-Agent': `leverframe/${VERSION}` };

interface DeviceCode {
  device_auth_id: string;
  user_code: string;
  interval: string;
  expires_in?: number;
}

interface DeviceGrant {
  authorization_code: string;
  code_verifier: string;
}

interface ChatGptTokenClaims {
  chatgpt_account_id?: string;
  'https://api.openai.com/auth'?: { chatgpt_account_id?: string };
}

export interface DeviceCodeOptions {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  signal?: AbortSignal;
}

export function extractChatGptAccountId(tokens: Pick<OAuthTokenResponse, 'access_token' | 'id_token'>): string | undefined {
  for (const token of [tokens.id_token, tokens.access_token]) {
    const payload = token?.split('.')[1];
    if (!payload || token!.split('.').length !== 3) continue;
    try {
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as ChatGptTokenClaims;
      const accountId = claims.chatgpt_account_id ?? claims['https://api.openai.com/auth']?.chatgpt_account_id;
      if (typeof accountId === 'string' && accountId.trim()) return accountId.trim();
    } catch {
      continue;
    }
  }
  return undefined;
}

export function chatGptPlanCredentialFromTokens(tokens: OAuthTokenResponse, previous?: StoredOAuthCredential): StoredOAuthCredential {
  return tokensToStoredCredential(
    tokens, previous?.refresh, extractChatGptAccountId(tokens) ?? previous?.accountId, { clientId: CODEX_CLIENT_ID },
  );
}

export function parseChatGptPlanCredential(raw: string | null): StoredOAuthCredential | null {
  const credential = parseStoredOAuthCredential(raw);
  return credential?.refresh && Number.isFinite(credential.expires) && isCodexAccessToken(credential.access)
    && credential.providerData?.['clientId'] === CODEX_CLIENT_ID ? credential : null;
}

function isCodexAccessToken(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]+$/.test(value) && !value.startsWith('sk-');
}

async function requestDeviceCode(): Promise<DeviceCode> {
  return withAbortTimeout(async signal => {
    const response = await fetch(`${ISSUER}/api/accounts/deviceauth/usercode`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ client_id: CODEX_CLIENT_ID }), signal,
    });
    if (!response.ok) throw new Error('Failed to start ChatGPT device authorization');
    return response.json() as Promise<DeviceCode>;
  }, 'ChatGPT device-code request timed out');
}

async function pollDeviceGrant(device: DeviceCode, timeoutMs: number): Promise<{ status: number; grant?: DeviceGrant }> {
  return withAbortTimeout(async signal => {
    const response = await fetch(`${ISSUER}/api/accounts/deviceauth/token`, {
      method: 'POST', headers: JSON_HEADERS, signal,
      body: JSON.stringify({ device_auth_id: device.device_auth_id, user_code: device.user_code }),
    });
    return { status: response.status, grant: response.ok ? await response.json() as DeviceGrant : undefined };
  }, 'ChatGPT device authorization poll timed out', timeoutMs);
}

async function exchangeDeviceGrant(grant: DeviceGrant, timeoutMs: number): Promise<OAuthTokenResponse> {
  return withAbortTimeout(async signal => {
    const response = await fetch(`${ISSUER}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: grant.authorization_code,
        redirect_uri: `${ISSUER}/deviceauth/callback`,
        client_id: CODEX_CLIENT_ID,
        code_verifier: grant.code_verifier,
      }).toString(),
      signal,
    });
    if (!response.ok) throw new Error(`ChatGPT token exchange failed (${response.status})`);
    return response.json() as Promise<OAuthTokenResponse>;
  }, 'ChatGPT token exchange timed out', timeoutMs);
}

async function waitForDeviceTokens(device: DeviceCode, options: DeviceCodeOptions): Promise<OAuthTokenResponse> {
  const sleep = options.sleep ?? sleepMs;
  const now = options.now ?? (() => Date.now());
  const intervalMs = Math.max(parseInt(device.interval, 10) || 5, 1) * 1000;
  const deadline = now() + positiveSecondsToMs(device.expires_in, DEVICE_CODE_DEFAULT_EXPIRES_MS);
  const remaining = () => Math.min(OAUTH_REQUEST_TIMEOUT_MS, Math.max(0, deadline - now()));
  while (now() < deadline) {
    options.signal?.throwIfAborted();
    try {
      const { status, grant } = await pollDeviceGrant(device, remaining());
      if (grant) return await exchangeDeviceGrant(grant, remaining());
      if (status !== 403 && status !== 404) throw new Error(`ChatGPT device authorization failed (${status})`);
    } catch (error) {
      if (now() >= deadline) throw new Error('ChatGPT device authorization timed out', { cause: error });
      throw error;
    }
    await sleep(Math.min(intervalMs + POLL_SAFETY_MARGIN_MS, Math.max(0, deadline - now())));
  }
  throw new Error('ChatGPT device authorization timed out');
}

export async function runChatGptPlanDeviceCodeFlow(
  onDeviceCode: (info: { url: string; userCode: string }) => void,
  options: DeviceCodeOptions = {},
): Promise<StoredOAuthCredential> {
  const device = await requestDeviceCode();
  onDeviceCode({ url: `${ISSUER}/codex/device`, userCode: device.user_code });
  return chatGptPlanCredentialFromTokens(await waitForDeviceTokens(device, options));
}

export async function refreshChatGptPlanCredential(credential: StoredOAuthCredential): Promise<StoredOAuthCredential> {
  if (!parseChatGptPlanCredential(JSON.stringify(credential))) {
    throw new Error('ChatGPT plan credentials are from a retired sign-in. Run leverframe providers auth openai-chatgpt-plan.');
  }
  const tokens = await postOAuthRefresh(`${ISSUER}/oauth/token`, new URLSearchParams({
    grant_type: 'refresh_token', refresh_token: credential.refresh, client_id: CODEX_CLIENT_ID,
  }), { contentType: 'form', errorPrefix: 'ChatGPT token refresh failed', includeStatus: true });
  return chatGptPlanCredentialFromTokens(tokens, credential);
}
