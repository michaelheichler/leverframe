import { loadPreferences } from './config.js';
import { resolveProviderAccountAuth } from './env.js';
import { loadRegistry } from './registry/io.js';
import { confirmRecovery, recordObservation, releaseReservation, reserveAccount } from './account-pool.js';
import type { CapacityObservation, PoolKey, ReserveResult } from './account-pool.js';
import type { RegistryAccount, RegistryProvider } from './registry/types.js';
import { createHash } from 'node:crypto';
import { recordPoolActivity } from './account-pool-activity.js';
import { accountModelsCache } from './registry/account-cache.js';
import { normalizeGoogleModelId } from './registry/google-model-id.js';
import { isTransientAuthFailure, TRANSIENT_AUTH_COOLDOWN_MS } from './transient-auth.js';

export interface PoolFailure {
  provider: string;
  accountId: string;
  statusCode?: number;
  body?: unknown;
  headers?: Headers | Record<string, string | undefined>;
  now: number;
}

function header(headers: PoolFailure['headers'], name: string): string | undefined {
  if (!headers) return undefined;
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  return Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function classifyPoolFailure(input: PoolFailure): CapacityObservation | undefined {
  if (input.statusCode === 401) {
    const transient = isTransientAuthFailure(input.statusCode, input.body);
    return { accountId: input.accountId, scope: { kind: 'account' }, source: `${input.provider}:authentication`,
      dimension: 'authentication', observedAt: input.now, status: transient ? 'rate_limited' : 'auth_failure',
      ...(transient ? { resetAt: input.now + TRANSIENT_AUTH_COOLDOWN_MS } : {}) };
  }
  if (input.statusCode !== 429 && input.statusCode !== 400 && input.statusCode !== 402) return undefined;
  let payload = input.body;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { payload = undefined; }
  }
  const error = record(record(payload)?.error);
  const types = [error?.type, error?.code, error?.status];
  const lowCredit = input.statusCode === 400 && error?.type === 'invalid_request_error'
    && typeof error?.message === 'string'
    && /^Your credit balance is too low to access the Anthropic API\./i.test(error.message);
  if (lowCredit || input.statusCode === 402
    || (input.statusCode === 429 && types.includes('insufficient_quota'))) {
    return {
      accountId: input.accountId, scope: { kind: 'account' }, source: `${input.provider}:billing`,
      observedAt: input.now, status: 'exhausted',
    };
  }
  if (input.statusCode !== 429) return undefined;
  const retry = header(input.headers, 'retry-after');
  const seconds = retry && /^\d+(?:\.\d+)?$/.test(retry) ? Number(retry) : undefined;
  const retryTime = seconds === undefined ? NaN : input.now + seconds * 1000;
  const retryAt = Number.isFinite(retryTime) && retryTime <= 8.64e15 ? retryTime : undefined;
  const blocked = ['requests', 'input-tokens', 'output-tokens']
    .filter(unit => header(input.headers, `anthropic-ratelimit-${unit}-remaining`) === '0');
  const resets = blocked.map(unit => Date.parse(header(input.headers, `anthropic-ratelimit-${unit}-reset`) ?? ''));
  const headerReset = resets.length && resets.every(Number.isFinite) ? Math.max(...resets) : undefined;
  const resetAt = retryAt !== undefined && headerReset !== undefined ? Math.max(retryAt, headerReset) : retryAt ?? headerReset;
  return {
    accountId: input.accountId, scope: { kind: 'pool' }, source: `${input.provider}:rejection`,
    observedAt: input.now, status: 'rate_limited', ...(resetAt === undefined ? {} : { resetAt }),
  };
}

export interface PoolBinding {
  account: RegistryAccount;
  apiKey: string;
  oauthAccountId?: string;
  providerData?: Record<string, unknown>;
  generation: string;
}

function accountGeneration(account: RegistryAccount): string {
  return createHash('sha256').update(account.authRef).digest('hex');
}

export function isConfiguredPool(providerId: string, billingType: 'api' | 'oauth'): boolean {
  const provider = loadRegistry().providers.find(item => item.id === providerId);
  return provider !== undefined && provider.id !== 'anthropic'
    && (provider.authType === 'none' ? 'api' : provider.authType ?? 'api') === billingType && Array.isArray(provider.accounts);
}

export function rememberConfiguredPool(managed: Set<string>, providerId: string, billingType: 'api' | 'oauth'): boolean {
  const key = `${providerId}:${billingType}`;
  if (isConfiguredPool(providerId, billingType)) managed.add(key);
  return managed.has(key);
}

export type PoolAttempt<T> = { kind: 'success'; value: T } | { kind: 'failure'; value: T; observation?: CapacityObservation };
export type PoolDispatchResult<T> = { kind: 'result'; value: T } | {
  kind: 'exhausted'; attempted: string[]; accounts: Array<{ accountId: string; status: string; resetAt?: number; retryAt?: number; reason?: 'billing' }>;
  missingCredentialAccounts?: string[];
};

export function poolExhaustionStatus(result: Extract<PoolDispatchResult<unknown>, { kind: 'exhausted' }>): 400 | 429 {
  return result.accounts.length > 0 && result.accounts.every(account => account.reason === 'billing') ? 400 : 429;
}

export function poolExhaustionMessage(result: Extract<PoolDispatchResult<unknown>, { kind: 'exhausted' }>): string {
  const retries = result.accounts.flatMap(account => account.retryAt === undefined
    ? [] : [`${account.accountId}: ${new Date(account.retryAt).toISOString()}`]);
  const retryMessage = retries.length ? ` Next upstream retry: ${retries.join(', ')}.` : '';
  if (poolExhaustionStatus(result) === 400) {
    const count = result.accounts.length;
    const subject = count === 1 ? 'The account is empty' : count === 2 ? 'Both accounts are empty' : `All ${count} accounts are empty`;
    return `Leverframe: ${subject}. No eligible account remains for this model. Accounts: ${result.accounts.map(account => account.accountId).join(', ')}.${retryMessage}`;
  }
  const resets = result.accounts.flatMap(account => account.resetAt === undefined
    ? [] : [`${account.accountId}: ${new Date(account.resetAt).toISOString()}`]);
  const failedAuth = result.accounts.filter(account => account.status === 'auth_failure').map(account => account.accountId);
  const billing = result.accounts.filter(account => account.reason === 'billing').map(account => account.accountId);
  const title = failedAuth.length && failedAuth.length === result.accounts.length
    ? 'Account pool unavailable.' : 'Account pool exhausted.';
  return `${title} Attempted: ${result.attempted.join(', ') || 'none'}.${resets.length ? ` Provider-reported resets: ${resets.join(', ')}.` : ''}${failedAuth.length ? ` Authentication failed for: ${failedAuth.join(', ')}. Repair or replace the affected credentials.` : ''}${billing.length ? ` Billing or payment action required for: ${billing.join(', ')}.` : ''}${retryMessage}`;
}

type AccountRejection = (account: RegistryAccount, provider: RegistryProvider) => Error | undefined;

function rejectedAccounts(provider: RegistryProvider, unavailable: string[], rejection: AccountRejection): string[] {
  const candidates = provider.accounts?.filter(account => account.enabled && !unavailable.includes(account.id)) ?? [];
  const rejected: string[] = [];
  let reason: Error | undefined;
  for (const account of candidates) {
    const error = rejection(account, provider);
    if (error) {
      rejected.push(account.id);
      reason = error;
    }
  }
  if (reason && rejected.length === candidates.length) throw reason;
  return rejected;
}

interface PoolDispatchOptions<T> {
  pool: PoolKey;
  sessionId?: string;
  accountId?: string;
  eligibleAccount?: (account: RegistryAccount, provider: RegistryProvider) => boolean;
  accountRejection?: AccountRejection;
  maxDispatches?: number;
  skipMissingCredentials?: boolean;
  dispatch: (binding: PoolBinding) => Promise<PoolAttempt<T>>;
}

interface PoolDispatchState<T> {
  attempted: string[];
  excluded: string[];
  failures: Array<{ accountId: string; status: string; resetAt?: number; reason?: 'billing' }>;
  lastFailure: T | undefined;
  dispatches: number;
  missingCredentialAccounts: string[];
}

type PoolStep<T> = { kind: 'retry' } | { kind: 'done'; result: PoolDispatchResult<T> };

interface ReservedAttempt {
  accounts: RegistryAccount[];
  latest: RegistryProvider | undefined;
  account: RegistryAccount | undefined;
  selection: Extract<ReserveResult, { kind: 'reserved' }>;
  failoverDisabled: boolean;
}

const RETRY = { kind: 'retry' } as const;

function finished<T>(value: T): PoolStep<T> {
  return { kind: 'done', result: { kind: 'result', value } };
}

function enabledProvider(providerId: string): RegistryProvider | undefined {
  return loadRegistry().providers.find(item => item.id === providerId && item.enabled);
}

function servesPoolModel<T>(cache: NonNullable<RegistryProvider['modelsCache']>, provider: RegistryProvider | undefined,
  options: PoolDispatchOptions<T>): boolean {
  return cache.models.some(model => model.upstreamModelId === options.pool.modelId || model.id === options.pool.modelId
    || (!!options.eligibleAccount && provider !== undefined
      && [model.id, model.upstreamModelId].some(id => normalizeGoogleModelId(id, model.npm ?? provider.api.npm).id === options.pool.modelId)));
}

function unavailableAccountIds<T>(provider: RegistryProvider | undefined, accounts: RegistryAccount[],
  options: PoolDispatchOptions<T>): string[] {
  const explicit = options.accountId !== undefined;
  const catalogued = !!provider?.modelsCache || accounts.some(account => account.modelsCache);
  const unavailable = accounts.filter(account => {
    const cache = provider && accountModelsCache(provider, account);
    return account.modelDiscoveryError || (explicit && account.id !== options.accountId)
      || (!!options.eligibleAccount && (!provider || !options.eligibleAccount(account, provider)))
      || (catalogued && !cache)
      || (cache && !servesPoolModel(cache, provider, options));
  }).map(account => account.id);
  if (provider && options.accountRejection) unavailable.push(...rejectedAccounts(provider, unavailable, options.accountRejection));
  return unavailable;
}

function exhaustedStep<T>(selection: Extract<ReserveResult, { kind: 'exhausted' }>, provider: RegistryProvider | undefined,
  failoverDisabled: boolean, state: PoolDispatchState<T>): PoolStep<T> {
  const pinned = selection.accounts.find(item => item.accountId === provider?.pinnedAccountId);
  if (!failoverDisabled && pinned
    && (pinned.status === 'rate_limited' || pinned.status === 'exhausted')
    && !state.excluded.includes(pinned.accountId)) {
    state.failures.push(pinned);
    state.excluded.push(pinned.accountId);
    return RETRY;
  }
  if (state.lastFailure !== undefined && failoverDisabled) return finished(state.lastFailure);
  const missingCredentialAccounts = state.missingCredentialAccounts;
  return { kind: 'done', result: { kind: 'exhausted', attempted: state.attempted, accounts: [...state.failures, ...selection.accounts],
    ...(missingCredentialAccounts.length ? { missingCredentialAccounts } : {}) } };
}

function billedAccount(latest: RegistryProvider | undefined, billingType: PoolKey['billingType'], accountId: string): RegistryAccount | undefined {
  return latest && (latest.authType === 'none' ? 'api' : latest.authType ?? 'api') === billingType
    ? latest.accounts?.find(item => item.id === accountId && item.enabled)
    : undefined;
}

async function settleAttempt<T>(options: PoolDispatchOptions<T>, state: PoolDispatchState<T>, reserved: ReservedAttempt,
  account: RegistryAccount, generation: string, result: PoolAttempt<T>): Promise<PoolStep<T>> {
  if (result.kind === 'success') {
    const { reservation, recoveryProbes } = reserved.selection;
    await confirmRecovery({ pool: options.pool, reservationId: reservation.id, generation, now: Date.now(),
      ...(recoveryProbes ? { expiredProbe: { accountId: reservation.accountId, recoveryProbes } } : {}) });
    return finished(result.value);
  }
  if (!result.observation) return finished(result.value);
  await recordObservation({ pool: options.pool, observation: result.observation, now: Date.now(), generation });
  if (result.observation.status === 'auth_failure' && !reserved.selection.probe) return finished(result.value);
  state.failures.push({ accountId: account.id, status: result.observation.status,
    ...(result.observation.source.endsWith(':billing') ? { reason: 'billing' as const } : {}),
    ...(result.observation.resetAt === undefined ? {} : { resetAt: result.observation.resetAt }) });
  state.lastFailure = result.value;
  if (reserved.failoverDisabled || (options.maxDispatches !== undefined && state.dispatches >= options.maxDispatches)) return finished(result.value);
  return RETRY;
}

async function dispatchAccount<T>(options: PoolDispatchOptions<T>, state: PoolDispatchState<T>, reserved: ReservedAttempt,
  account: RegistryAccount): Promise<PoolStep<T>> {
  const auth = reserved.latest?.authType === 'none' && account.authRef === 'none:anonymous'
    ? { apiKey: 'anonymous' } : await resolveProviderAccountAuth(options.pool.providerId, account);
  if (!auth.apiKey) {
    if (!options.skipMissingCredentials) throw new Error(`Credential unavailable for account ${account.id}`);
    state.missingCredentialAccounts.push(account.id);
    state.excluded.push(account.id);
    if (reserved.failoverDisabled) return { kind: 'done', result: { kind: 'exhausted', attempted: state.attempted,
      accounts: [...state.failures], missingCredentialAccounts: state.missingCredentialAccounts } };
    return RETRY;
  }
  state.attempted.push(account.id);
  state.excluded.push(account.id);
  const generation = accountGeneration(account);
  await recordPoolActivity(options.pool, account.id, state.excluded.length > 1, reserved.selection.switchReason);
  state.dispatches++;
  const result = await options.dispatch({ account, apiKey: auth.apiKey, oauthAccountId: auth.accountId, providerData: auth.providerData, generation });
  return settleAttempt(options, state, reserved, account, generation, result);
}

async function attemptReservation<T>(options: PoolDispatchOptions<T>, state: PoolDispatchState<T>,
  reserved: ReservedAttempt): Promise<PoolStep<T>> {
  const { account, latest, selection } = reserved;
  if (!account) {
    state.attempted.push(selection.reservation.accountId);
    state.excluded.push(selection.reservation.accountId);
    return RETRY;
  }
  const selected = reserved.accounts.find(item => item.id === account.id);
  if (!selected || accountGeneration(selected) !== accountGeneration(account)) return RETRY;
  if ((options.eligibleAccount && (!latest || !options.eligibleAccount(account, latest)))
    || (latest && options.accountRejection?.(account, latest))) {
    state.excluded.push(account.id);
    return RETRY;
  }
  return dispatchAccount(options, state, reserved, account);
}

async function dispatchRound<T>(options: PoolDispatchOptions<T>, state: PoolDispatchState<T>): Promise<PoolStep<T>> {
  const provider = enabledProvider(options.pool.providerId);
  const accounts = provider?.accounts ?? [];
  const explicit = options.accountId !== undefined;
  const unavailable = unavailableAccountIds(provider, accounts, options);
  const preferences = loadPreferences();
  const failoverDisabled = explicit || preferences.accountPoolFailover === false;
  const selection = await reserveAccount({
    pool: options.pool, sessionId: explicit ? undefined : options.sessionId,
    accounts: accounts.map(account => ({ ...account, generation: accountGeneration(account) })),
    balancing: explicit ? false : preferences.accountPoolBalancing !== false,
    pinnedAccountId: explicit ? options.accountId : provider?.pinnedAccountId,
    quotaThresholdPercent: failoverDisabled ? 0 : preferences.accountPoolQuotaThresholdPercent,
    now: Date.now(), excludeAccountIds: [...state.excluded, ...unavailable],
  });
  if (selection.kind === 'exhausted') return exhaustedStep(selection, provider, failoverDisabled, state);
  const latest = enabledProvider(options.pool.providerId);
  const account = billedAccount(latest, options.pool.billingType, selection.reservation.accountId);
  try {
    return await attemptReservation(options, state, { accounts, latest, account, selection, failoverDisabled });
  } finally {
    await releaseReservation({ pool: options.pool, reservationId: selection.reservation.id, now: Date.now() });
  }
}

export async function dispatchWithPool<T>(options: PoolDispatchOptions<T>): Promise<PoolDispatchResult<T>> {
  const state: PoolDispatchState<T> = {
    attempted: [], excluded: [], failures: [], lastFailure: undefined, dispatches: 0, missingCredentialAccounts: [],
  };
  while (true) {
    const step = await dispatchRound(options, state);
    if (step.kind === 'done') return step.result;
  }
}
