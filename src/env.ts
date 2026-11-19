
import { ANTHROPIC_API_ORIGIN, CONFLICTING_ENV_VARS, OPENAI_CHATGPT_PLAN_PROVIDER_ID } from './constants.js';
import { claudeCodeClientModelId } from './context-model-id.js';
import {
  oauthCredentialToKeychainJson,
  parseStoredOAuthCredential,
  type StoredOAuthCredential,
} from './oauth/types.js';
import { refreshStoredOAuthCredential, oauthCredentialShouldRefresh } from './oauth/refresh.js';
import { parseChatGptPlanCredential } from './oauth/chatgpt-codex-login.js';
import { resolveChatGptPlanAuth, resolveStoredChatGptPlanCredential } from './oauth/chatgpt-codex-credential.js';
import type { ConflictInfo } from './types.js';
import {
  deleteStoredCredential,
  peekStoredCredential,
  readStoredCredential,
  writeStoredCredential,
} from './credential-store.js';
import { withCredentialMutationLock } from './registry/lock.js';
import type { RegistryAccount } from './registry/types.js';

export { classifyKeyringError } from './credential-store.js';

const HTTP_PROXY_AUTH_USER = 'leverframe';

export const HTTP_PROXY_ANTHROPIC_PLACEHOLDER_KEY = 'sk-ant-api03-leverframe-http-proxy';

export { ANTHROPIC_API_ORIGIN } from './constants.js';

export function ensureAnthropicProxyChildAuth(env: NodeJS.ProcessEnv): void {
  const apiKey = env['ANTHROPIC_API_KEY']?.trim();
  const authToken = env['ANTHROPIC_AUTH_TOKEN']?.trim();
  if (apiKey || authToken) return;
  env['ANTHROPIC_API_KEY'] = HTTP_PROXY_ANTHROPIC_PLACEHOLDER_KEY;
}

export function withProxyAnthropicOriginSettings(claudeArgs: string[]): string[] {
  const hasSettings = claudeArgs.some(arg => arg === '--settings' || arg.startsWith('--settings='));
  if (hasSettings) return [...claudeArgs];
  return [
    '--settings',
    JSON.stringify({ env: { ANTHROPIC_BASE_URL: ANTHROPIC_API_ORIGIN } }),
    ...claudeArgs,
  ];
}

export function detectConflicts(): ConflictInfo[] {
  return CONFLICTING_ENV_VARS
    .filter(name => process.env[name] !== undefined)
    .map(name => ({ name, value: process.env[name]! }));
}

export function applyClaudeCodeThirdPartyCompat(env: NodeJS.ProcessEnv): void {

  env['ENABLE_TOOL_SEARCH'] = 'true';

  env['CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT'] = '0';
}

export function buildChildEnv(
  baseUrl: string,
  model: string,
  apiKey: string,
  proxyPort?: number,
  contextWindow?: number,
  enableGatewayDiscovery?: boolean,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of CONFLICTING_ENV_VARS) {
    delete env[name];
  }
  env['ANTHROPIC_BASE_URL'] = proxyPort
    ? `http://127.0.0.1:${proxyPort}`
    : baseUrl;
  env['ANTHROPIC_API_KEY'] = apiKey;
  env['ANTHROPIC_MODEL'] = claudeCodeClientModelId(model, contextWindow);
  delete env['CLAUDE_CODE_MAX_CONTEXT_TOKENS'];

  if (typeof contextWindow === 'number' && Number.isFinite(contextWindow) && contextWindow > 0) {
    env['CLAUDE_CODE_MAX_CONTEXT_TOKENS'] = String(contextWindow);
  }
  if (enableGatewayDiscovery) {
    env['CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY'] = '1';
  }
  applyClaudeCodeThirdPartyCompat(env);
  return env;
}

export function applyAnthropicProxyEnvNormalization(env: NodeJS.ProcessEnv): void {
  for (const name of CONFLICTING_ENV_VARS) {
    if (name === 'ANTHROPIC_API_KEY' || name === 'ANTHROPIC_AUTH_TOKEN' || name === 'ANTHROPIC_MODEL') continue;
    delete env[name];
  }
  const noProxy = env['NO_PROXY'] ?? env['no_proxy'];
  if (noProxy !== undefined) {
    const filtered = noProxy
      .split(',')
      .map(value => value.trim())
      .filter(Boolean)
      .filter(value => {
        const entry = value.toLowerCase().replace(/^https?:\/\//, '');
        const host = entry.replace(/:\d+$/, '');
        if (host === '*') return false;
        const suffix = host.startsWith('*.') ? host.slice(1) : host;
        const bypassesAnthropic = suffix.startsWith('.')
          ? 'api.anthropic.com'.endsWith(suffix)
          : 'api.anthropic.com' === suffix || 'api.anthropic.com'.endsWith(`.${suffix}`);
        return !bypassesAnthropic;
      })
      .join(',');
    if (filtered) {
      env['NO_PROXY'] = filtered;
      env['no_proxy'] = filtered;
    } else {
      delete env['NO_PROXY'];
      delete env['no_proxy'];
    }
  }
  env['ANTHROPIC_BASE_URL'] = ANTHROPIC_API_ORIGIN;
}

export function buildHttpProxyChildEnv(
  proxyPort: number,
  caCertPath: string,
  proxyToken?: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  applyAnthropicProxyEnvNormalization(env);
  delete env['CLAUDE_CODE_MAX_CONTEXT_TOKENS'];
  const proxyUrl = proxyToken
    ? `http://${HTTP_PROXY_AUTH_USER}:${encodeURIComponent(proxyToken)}@127.0.0.1:${proxyPort}`
    : `http://127.0.0.1:${proxyPort}`;
  env['HTTPS_PROXY'] = proxyUrl;
  env['HTTP_PROXY'] = proxyUrl;
  env['https_proxy'] = proxyUrl;
  env['http_proxy'] = proxyUrl;
  env['NODE_EXTRA_CA_CERTS'] = caCertPath;

  env['CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT'] = '1';
  ensureAnthropicProxyChildAuth(env);
  return env;
}

export function providerKeyringAccount(providerId: string): string {
  return `provider:${providerId}`;
}

export function oauthProviderKeyringAccount(providerId: string): string {
  return `oauth:provider:${providerId}`;
}

function oauthProviderIdFromAccount(account: string): string | null {
  const prefix = 'oauth:provider:';
  return account.startsWith(prefix) ? account.slice(prefix.length).split(':')[0] || null : null;
}

const oauthRefreshInflight = new Map<string, Promise<string | null>>();

export type ParsedAuthRef =
  | { kind: 'keyring'; account: string }
  | { kind: 'env'; varName: string }
  | { kind: 'none' };

export function parseAuthRef(authRef: string): ParsedAuthRef | null {
  if (authRef === 'none:anonymous') return { kind: 'none' };
  if (authRef.startsWith('keyring:')) {
    const account = authRef.slice('keyring:'.length);
    return account ? { kind: 'keyring', account } : null;
  }
  if (authRef.startsWith('env:')) {
    const varName = authRef.slice('env:'.length);
    return varName ? { kind: 'env', varName } : null;
  }
  return null;
}

export function leverframeKeyEnvVar(providerId: string): string {
  return `LEVERFRAME_KEY_${providerId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

function readEnvCredential(varName: string): string | null {
  const raw = process.env[varName];
  if (!raw?.trim()) return null;
  return raw.trim().split(/\r?\n/)[0]?.trim() || null;
}

async function readKeyringAccount(account: string, diag?: (msg: string) => void): Promise<string | null> {
  return readStoredCredential(account, diag);
}

async function writeKeyringAccount(
  account: string,
  key: string,
  diag?: (msg: string) => void,
): Promise<boolean> {
  return writeStoredCredential(account, key, diag);
}

async function deleteKeyringAccount(account: string, diag?: (msg: string) => void): Promise<boolean> {
  return deleteStoredCredential(account, diag);
}

export interface ResolveCredentialOptions {

  rejectedAccessToken?: string;
}

export async function resolveProviderCredential(
  providerId: string,
  authRef: string,
  diag?: (msg: string) => void,
  options: ResolveCredentialOptions = {},
): Promise<string | null> {
  const parsed = parseAuthRef(authRef);
  if (!parsed || parsed.kind === 'none' || providerId === 'openai-oauth' || isRetiredOpenAiKeyringRef(parsed)) return null;
  const planAccount = chatGptPlanKeyringAccount(parsed);
  if (providerId === OPENAI_CHATGPT_PLAN_PROVIDER_ID) {
    return (await resolveChatGptPlanAuth(planAccount, refreshOAuthKeyringAccount, diag, options.rejectedAccessToken)).apiKey;
  }
  if (planAccount) return null;

  const namespaced = readEnvCredential(leverframeKeyEnvVar(providerId));
  if (namespaced && namespaced !== options.rejectedAccessToken) return namespaced;

  if (parsed.kind === 'env') {
    const value = readEnvCredential(parsed.varName);
    return value === options.rejectedAccessToken ? null : value;
  }

  return readProviderSecret(parsed.account, diag, options.rejectedAccessToken);
}

export interface StoredProviderCredential {
  value: string | null;
  refreshDue: boolean;
  accountId?: string;
  providerData?: Record<string, unknown>;
}

export interface ResolvedProviderAuth {
  apiKey: string | null;
  accountId?: string;
  providerData?: Record<string, unknown>;
}

function chatGptPlanKeyringAccount(ref: ParsedAuthRef | null): string | undefined {
  return ref?.kind === 'keyring' && oauthProviderIdFromAccount(ref.account) === OPENAI_CHATGPT_PLAN_PROVIDER_ID
    ? ref.account : undefined;
}

function isRetiredOpenAiKeyringRef(ref: ParsedAuthRef | null): boolean {
  if (ref?.kind !== 'keyring') return false;
  const providerId = oauthProviderIdFromAccount(ref.account);
  return providerId === 'openai' || providerId === 'openai-oauth';
}

export async function resolveStoredAccountCredential(providerId: string, account: RegistryAccount): Promise<StoredProviderCredential> {
  const parsed = parseAuthRef(account.authRef);
  const planAccount = chatGptPlanKeyringAccount(parsed);
  if (providerId === OPENAI_CHATGPT_PLAN_PROVIDER_ID) return resolveStoredChatGptPlanCredential(planAccount);
  if (!parsed || planAccount || providerId === 'openai-oauth' || isRetiredOpenAiKeyringRef(parsed)) {
    return { value: null, refreshDue: false };
  }
  if (parsed.kind === 'none') return { value: 'anonymous', refreshDue: false };
  if (parsed.kind === 'env') return { value: readEnvCredential(parsed.varName), refreshDue: false };
  const raw = await peekStoredCredential(parsed.account);
  const credential = parseStoredOAuthCredential(raw);
  return { value: decodeProviderSecret(raw), refreshDue: credential !== null && oauthCredentialShouldRefresh(credential, providerId),
    ...(credential?.accountId ? { accountId: credential.accountId } : {}),
    ...(credential?.providerData ? { providerData: credential.providerData } : {}) };
}

export async function resolveProviderAccountAuth(
  providerId: string,
  account: RegistryAccount,
  diag?: (msg: string) => void,
): Promise<ResolvedProviderAuth> {
  const parsed = parseAuthRef(account.authRef);
  const planAccount = chatGptPlanKeyringAccount(parsed);
  if (providerId === OPENAI_CHATGPT_PLAN_PROVIDER_ID) return resolveChatGptPlanAuth(planAccount, refreshOAuthKeyringAccount, diag);
  if (!parsed || parsed.kind === 'none' || planAccount || providerId === 'openai-oauth' || isRetiredOpenAiKeyringRef(parsed)) {
    return { apiKey: null };
  }
  if (parsed.kind === 'env') return { apiKey: readEnvCredential(parsed.varName) };
  const raw = await readKeyringAccount(parsed.account, diag);
  const credential = parseStoredOAuthCredential(raw);
  if (!credential || !raw) return { apiKey: decodeProviderSecret(raw) };
  if (!credential.accessRejected && !oauthCredentialShouldRefresh(credential, providerId)) {
    return { apiKey: credential.access, accountId: credential.accountId, providerData: credential.providerData };
  }
  const apiKey = await refreshOAuthKeyringAccount(parsed.account, providerId, raw, diag);
  if (!apiKey) return { apiKey: null };
  const refreshed = parseStoredOAuthCredential(await readKeyringAccount(parsed.account, diag));
  return refreshed?.access === apiKey
    ? { apiKey, accountId: refreshed.accountId, providerData: refreshed.providerData }
    : { apiKey };
}

export async function resolveProviderAuth(
  providerId: string,
  authRef: string,
  diag?: (msg: string) => void,
): Promise<ResolvedProviderAuth> {
  const parsed = parseAuthRef(authRef);
  const planAccount = chatGptPlanKeyringAccount(parsed);
  if (providerId === OPENAI_CHATGPT_PLAN_PROVIDER_ID) return resolveChatGptPlanAuth(planAccount, refreshOAuthKeyringAccount, diag);
  if (planAccount || providerId === 'openai-oauth' || isRetiredOpenAiKeyringRef(parsed)) return { apiKey: null };
  if (!parsed || parsed.kind !== 'keyring' || readEnvCredential(leverframeKeyEnvVar(providerId))) {
    return { apiKey: await resolveProviderCredential(providerId, authRef, diag) };
  }
  const raw = await readKeyringAccount(parsed.account, diag);
  const oauthProviderId = oauthProviderIdFromAccount(parsed.account);
  const credential = oauthProviderId ? parseStoredOAuthCredential(raw) : null;
  if (!credential || !oauthProviderId || !raw) return { apiKey: decodeProviderSecret(raw) };
  if (!credential.accessRejected && !oauthCredentialShouldRefresh(credential, oauthProviderId)) {
    return { apiKey: credential.access, accountId: credential.accountId, providerData: credential.providerData };
  }
  const apiKey = await refreshOAuthKeyringAccount(parsed.account, oauthProviderId, raw, diag);
  if (!apiKey) return { apiKey: null };
  const refreshed = parseStoredOAuthCredential(await readKeyringAccount(parsed.account, diag));
  return refreshed?.access === apiKey
    ? { apiKey, accountId: refreshed.accountId, providerData: refreshed.providerData }
    : { apiKey };
}

function storedOAuthRefreshDue(account: string, providerId: string, raw: string | null): boolean {
  if (!raw || !oauthProviderIdFromAccount(account)) return false;
  const credential = parseStoredOAuthCredential(raw.trim());
  return credential !== null && oauthCredentialShouldRefresh(credential, providerId);
}

/** Because diagnostics must not refresh OAuth tokens over the network. */
export async function resolveStoredProviderCredential(
  providerId: string,
  authRef: string,
): Promise<StoredProviderCredential> {
  const parsed = parseAuthRef(authRef);
  const planAccount = chatGptPlanKeyringAccount(parsed);
  if (providerId === OPENAI_CHATGPT_PLAN_PROVIDER_ID) return resolveStoredChatGptPlanCredential(planAccount);
  if (!parsed || parsed.kind === 'none' || planAccount || providerId === 'openai-oauth' || isRetiredOpenAiKeyringRef(parsed)) {
    return { value: null, refreshDue: false };
  }
  const namespaced = readEnvCredential(leverframeKeyEnvVar(providerId));
  if (namespaced) return { value: providerId === 'antigravity' ? null : namespaced, refreshDue: false };
  if (parsed.kind === 'env') return { value: readEnvCredential(parsed.varName), refreshDue: false };
  const raw = await peekStoredCredential(parsed.account);
  if (providerId === 'antigravity') {
    const credential = parseStoredOAuthCredential(raw);
    if (namespaced || oauthProviderIdFromAccount(parsed.account) !== 'antigravity' || !credential?.accountId) {
      return { value: null, refreshDue: false };
    }
    return {
      value: credential.access, refreshDue: oauthCredentialShouldRefresh(credential, providerId),
      accountId: credential.accountId, providerData: credential.providerData,
    };
  }
  return { value: decodeProviderSecret(raw), refreshDue: storedOAuthRefreshDue(parsed.account, providerId, raw) };
}

export async function resolveProviderOAuthAccountId(
  authRef: string,
  diag?: (msg: string) => void,
): Promise<string | undefined> {
  const parsed = parseAuthRef(authRef);
  if (!parsed || parsed.kind !== 'keyring' || !oauthProviderIdFromAccount(parsed.account) || isRetiredOpenAiKeyringRef(parsed)) return undefined;
  const raw = await readKeyringAccount(parsed.account, diag);
  return parseStoredOAuthCredential(raw)?.accountId;
}

export async function resolveProviderOAuthProviderData(
  authRef: string,
  diag?: (msg: string) => void,
): Promise<Record<string, unknown> | undefined> {
  const parsed = parseAuthRef(authRef);
  if (!parsed || parsed.kind !== 'keyring' || !oauthProviderIdFromAccount(parsed.account) || isRetiredOpenAiKeyringRef(parsed)) return undefined;
  const raw = await readKeyringAccount(parsed.account, diag);
  return (chatGptPlanKeyringAccount(parsed) ? parseChatGptPlanCredential(raw) : parseStoredOAuthCredential(raw))?.providerData;
}

function decodeProviderSecret(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return trimmed;
  const oauth = parseStoredOAuthCredential(trimmed);
  if (oauth) return oauth.access;
  try {
    const parsed = JSON.parse(trimmed) as { type?: string; access?: string; token?: string };
    if (parsed.type === 'oauth' && typeof parsed.access === 'string') return parsed.access;
    if (parsed.type === 'wellknown' && typeof parsed.token === 'string') return parsed.token;
  } catch {

  }
  return trimmed;
}

async function refreshOAuthKeyringAccount(
  account: string,
  providerId: string,
  initialRaw: string,
  diag?: (msg: string) => void,
  rejectedAccessToken?: string,
): Promise<string | null> {
  const inflightKey = `${account}\0${rejectedAccessToken ?? ''}`;
  const existing = oauthRefreshInflight.get(inflightKey);
  if (existing) return existing;

  const work = withCredentialMutationLock(`keyring:${account}`, async (): Promise<string | null> => {
    let raw = initialRaw;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const latestRaw = await readKeyringAccount(account, diag);
      if (!latestRaw) return null;
      raw = latestRaw;
      const chatGptPlan = providerId === OPENAI_CHATGPT_PLAN_PROVIDER_ID;
      const credential = chatGptPlan ? parseChatGptPlanCredential(raw) : parseStoredOAuthCredential(raw);
      if (!credential) {
        if (chatGptPlan) return null;
        const decoded = decodeProviderSecret(raw);
        return decoded === rejectedAccessToken ? null : decoded;
      }
      const forceRefresh = credential.access === rejectedAccessToken || credential.accessRejected === true;
      if (!forceRefresh && !oauthCredentialShouldRefresh(credential, providerId)) return credential.access;

      let refreshed: StoredOAuthCredential;
      try {
        refreshed = await refreshStoredOAuthCredential(providerId, credential);
      } catch (error) {
        diag?.(error instanceof Error ? error.message : String(error));
        if (!forceRefresh && credential.access && credential.expires > Date.now()) return credential.access;
        throw error;
      }

      if (await readKeyringAccount(account, diag) !== raw) continue;
      const accessRejected = refreshed.access === rejectedAccessToken
        || (credential.accessRejected === true && refreshed.access === credential.access);
      const replacement: StoredOAuthCredential = accessRejected
        ? { ...refreshed, accessRejected: true }
        : refreshed;
      const saved = await writeKeyringAccount(
        account,
        oauthCredentialToKeychainJson(replacement),
        diag,
      );
      if (!saved) throw new Error('Could not persist refreshed OAuth credential');
      return accessRejected ? null : refreshed.access;
    }
    throw new Error('OAuth credential changed repeatedly while refresh was in progress');
  });

  oauthRefreshInflight.set(inflightKey, work);
  try {
    return await work;
  } finally {
    if (oauthRefreshInflight.get(inflightKey) === work) oauthRefreshInflight.delete(inflightKey);
  }
}

async function readProviderSecret(
  account: string,
  diag?: (msg: string) => void,
  rejectedAccessToken?: string,
): Promise<string | null> {
  const raw = await readKeyringAccount(account, diag);
  if (!raw) return null;

  const oauthProviderId = oauthProviderIdFromAccount(account);
  if (oauthProviderId && raw.trim().startsWith('{')) {
    const credential = parseStoredOAuthCredential(raw);
    if (credential && credential.access !== rejectedAccessToken && !credential.accessRejected
      && !oauthCredentialShouldRefresh(credential, oauthProviderId)) return credential.access;
    return refreshOAuthKeyringAccount(account, oauthProviderId, raw, diag, rejectedAccessToken);
  }
  const decoded = decodeProviderSecret(raw);
  return decoded === rejectedAccessToken ? null : decoded;
}

export async function saveProviderCredential(
  authRef: string,
  key: string,
  diag?: (msg: string) => void,
): Promise<boolean> {
  const parsed = parseAuthRef(authRef);
  if (!parsed || parsed.kind !== 'keyring') return false;
  return writeKeyringAccount(parsed.account, key, diag);
}

export async function deleteProviderCredential(
  authRef: string,
  diag?: (msg: string) => void,
): Promise<boolean> {
  const parsed = parseAuthRef(authRef);
  if (!parsed || parsed.kind !== 'keyring') return false;
  return deleteKeyringAccount(parsed.account, diag);
}
