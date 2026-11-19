import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { _credentialStoreInternals } from '../src/credential-store.js';
import { getProvidersPath } from '../src/paths.js';
import { saveChatGptPlanSignIn } from '../src/registry/chatgpt-plan-account.js';
import { loadRegistry, saveRegistry } from '../src/registry/io.js';
import type { RegistryAccount, RegistryProvider } from '../src/registry/types.js';
import { planCredential, retiredSignInCredential } from './fixtures/chatgpt-plan-credential.js';

const defaultRef = 'keyring:oauth:provider:openai-chatgpt-plan';
const alphaRef = 'keyring:oauth:provider:openai-chatgpt-plan::credential::v1:00000000000000000000000000000001';
const betaRef = 'keyring:oauth:provider:openai-chatgpt-plan::credential::v1:00000000000000000000000000000002';
let home: string;
let keyring: Map<string, string>;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'leverframe-plan-sign-in-'));
  vi.stubEnv('LEVERFRAME_HOME', home);
  keyring = new Map();
  vi.spyOn(_credentialStoreInternals, 'keyringOperation').mockImplementation(async input => {
    if (input.operation === 'read' || input.operation === 'peek') return { ok: true, value: keyring.get(input.account) ?? null };
    if (input.operation === 'write') keyring.set(input.account, input.value);
    if (input.operation === 'delete') keyring.delete(input.account);
    return { ok: true, value: null };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function store(ref: string, credential: object) {
  keyring.set(ref.slice('keyring:'.length), JSON.stringify(credential));
}

function stored(ref: string) {
  return JSON.parse(keyring.get(ref.slice('keyring:'.length)) ?? 'null');
}

function savePlanProvider(authRef: string, accounts?: RegistryAccount[]) {
  const provider: RegistryProvider = {
    id: 'openai-chatgpt-plan', templateId: 'openai-chatgpt-plan', name: 'ChatGPT plan', enabled: true,
    authType: 'oauth', authRef, api: {}, addedAt: '2026-11-19', ...(accounts ? { accounts } : {}),
  };
  saveRegistry({ schemaVersion: 1, providers: [provider] });
  expect(getProvidersPath().startsWith(home)).toBe(true);
}

function twoValidAccounts() {
  store(alphaRef, planCredential('alpha-access', 'alpha'));
  store(betaRef, planCredential('beta-access', 'beta'));
  savePlanProvider(alphaRef, [
    { id: 'alpha', authRef: alphaRef, enabled: true },
    { id: 'beta', authRef: betaRef, enabled: true },
  ]);
}

const persistDefault = () => vi.fn(async () => ({ id: 'openai-chatgpt-plan' } as RegistryProvider));

it('persists the first sign-in as the default provider when none exists', async () => {
  const persist = persistDefault();

  const provider = await saveChatGptPlanSignIn(planCredential('first-access', 'first'), persist);

  expect(provider).toEqual({ id: 'openai-chatgpt-plan' });
  expect(persist).toHaveBeenCalledTimes(1);
  expect(keyring.size).toBe(0);
});

it('replaces the credential of the account that signed in again', async () => {
  twoValidAccounts();
  const persist = persistDefault();

  await saveChatGptPlanSignIn(planCredential('beta-renewed', 'beta'), persist);

  expect([stored(alphaRef)?.access, stored(betaRef)?.access]).toEqual(['alpha-access', 'beta-renewed']);
  expect(loadRegistry().providers[0]?.accounts?.map(account => account.id)).toEqual(['alpha', 'beta']);
  expect(persist).not.toHaveBeenCalled();
});

it('overwrites a retired Sign in with ChatGPT credential when no valid account remains', async () => {
  store(defaultRef, retiredSignInCredential('retired-access', 'old'));
  savePlanProvider(defaultRef);
  const persist = persistDefault();

  await saveChatGptPlanSignIn(planCredential('codex-access', 'new'), persist);

  expect(stored(defaultRef)).toMatchObject({ access: 'codex-access', providerData: { clientId: 'app_EMoamEEZ73f0CkXaXp7hrann' } });
  expect((loadRegistry().providers[0]?.accounts ?? []).map(account => account.authRef)).toEqual([defaultRef]);
  expect(persist).not.toHaveBeenCalled();
});

function retiredBesideValidAlpha() {
  store(defaultRef, retiredSignInCredential('retired-access', 'old'));
  store(alphaRef, planCredential('alpha-access', 'alpha'));
  savePlanProvider(defaultRef, [
    { id: 'retired', authRef: defaultRef, enabled: true },
    { id: 'alpha', authRef: alphaRef, enabled: true },
  ]);
}

it('reuses the retired slot for a new ChatGPT account instead of adding one', async () => {
  retiredBesideValidAlpha();

  await saveChatGptPlanSignIn(planCredential('beta-access', 'beta'), persistDefault());

  expect(loadRegistry().providers[0]?.accounts?.map(account => account.authRef)).toEqual([defaultRef, alphaRef]);
  expect([stored(defaultRef)?.access, stored(alphaRef)?.access]).toEqual(['beta-access', 'alpha-access']);
});

it('renews the matching valid account and leaves the retired slot alone', async () => {
  retiredBesideValidAlpha();

  await saveChatGptPlanSignIn(planCredential('alpha-renewed', 'alpha'), persistDefault());

  expect(loadRegistry().providers[0]?.accounts?.map(account => account.authRef)).toEqual([defaultRef, alphaRef]);
  expect([stored(defaultRef)?.access, stored(alphaRef)?.access]).toEqual(['retired-access', 'alpha-renewed']);
});

it('adds a named account even when a retired slot is free', async () => {
  retiredBesideValidAlpha();

  await saveChatGptPlanSignIn(planCredential('beta-access', 'beta'), persistDefault(), { name: 'Beta work' });

  const accounts = loadRegistry().providers[0]?.accounts ?? [];
  expect(accounts).toHaveLength(3);
  expect(stored(accounts.find(account => account.name === 'Beta work')!.authRef)?.access).toBe('beta-access');
  expect(stored(defaultRef)?.access).toBe('retired-access');
});

it('adds a different ChatGPT account beside the existing valid accounts', async () => {
  twoValidAccounts();
  const persist = persistDefault();

  await saveChatGptPlanSignIn(planCredential('gamma-access', 'gamma'), persist);

  const accounts = loadRegistry().providers[0]?.accounts ?? [];
  const added = accounts.filter(account => account.authRef !== alphaRef && account.authRef !== betaRef);
  expect(accounts).toHaveLength(3);
  expect(added.map(account => stored(account.authRef)?.access)).toEqual(['gamma-access']);
  expect([stored(alphaRef)?.access, stored(betaRef)?.access]).toEqual(['alpha-access', 'beta-access']);
  expect(persist).not.toHaveBeenCalled();
});

it('adds a named account even when the same ChatGPT account already exists', async () => {
  twoValidAccounts();

  await saveChatGptPlanSignIn(planCredential('beta-second', 'beta'), persistDefault(), { name: 'Beta work' });

  const accounts = loadRegistry().providers[0]?.accounts ?? [];
  expect(accounts.find(account => account.name === 'Beta work')).toBeDefined();
  expect(stored(betaRef)?.access).toBe('beta-access');
});
