import { updateRegistry } from './io.js';
import { OPENAI_CHATGPT_PLAN_PROVIDER_ID } from '../constants.js';
import type { CachedModel, ProviderRegistry, RegistryAccount, RegistryProvider } from './types.js';
import type { RefreshProviderResult } from './refresh-models.js';
import { randomUUID } from 'node:crypto';
import { primaryRegistryAccountId } from './account-cache.js';

type AccountDiscovery = (account: RegistryAccount) => Promise<{ models: CachedModel[]; oauthAccountId?: string }>;
type DiscoveredCatalog = Awaited<ReturnType<AccountDiscovery>>;
type AccountCatalog = DiscoveredCatalog & { fetchedAt: string };
type PublishedCache = RegistryAccount['modelsCache'];

type DiscoveryClaim =
  | { kind: 'manual'; generation: string }
  | { kind: 'scheduled'; generation?: string; fetchedAt?: string };

export type PrimaryCatalogClaim = { accountId: string; authRef: string; claim: DiscoveryClaim };

function liveAccount(registry: ProviderRegistry, provider: RegistryProvider, account: RegistryAccount) {
  const current = registry.providers.find(item => item.id === provider.id && item.enabled);
  const target = current?.accounts?.find(item => item.id === account.id && item.enabled && item.authRef === account.authRef);
  return current && target ? { current, target } : undefined;
}

function livePrimaryAccount(registry: ProviderRegistry, provider: RegistryProvider) {
  const current = registry.providers.find(item => item.id === provider.id && item.enabled);
  const primaryId = current && primaryRegistryAccountId(current);
  const target = current?.accounts?.find(item => item.id === primaryId && item.enabled);
  return current && target ? { current, target } : undefined;
}

function holdsClaim(target: RegistryAccount, claim: DiscoveryClaim, publishedCache: PublishedCache = target.modelsCache): boolean {
  if (target.modelDiscoveryGeneration !== claim.generation) return false;
  return claim.kind === 'manual' || publishedCache?.fetchedAt === claim.fetchedAt;
}

function claimManualDiscovery(target: RegistryAccount): DiscoveryClaim {
  const generation = randomUUID();
  target.modelDiscoveryGeneration = generation;
  return { kind: 'manual', generation };
}

function claimScheduledDiscovery(target: RegistryAccount, publishedCache: PublishedCache = target.modelsCache): DiscoveryClaim {
  return { kind: 'scheduled', generation: target.modelDiscoveryGeneration, fetchedAt: publishedCache?.fetchedAt };
}

function claimDiscovery(provider: RegistryProvider, account: RegistryAccount, scheduled: boolean): DiscoveryClaim | undefined {
  return updateRegistry(registry => {
    const target = liveAccount(registry, provider, account)?.target;
    if (!target) return undefined;
    return scheduled ? claimScheduledDiscovery(target) : claimManualDiscovery(target);
  });
}

function publishProviderCache(provider: RegistryProvider, cache: AccountCatalog): void {
  provider.modelsCache = cache;
  provider.refreshedAt = cache.fetchedAt;
  delete provider.modelDiscoveryError;
}

function publishAccountCatalog(provider: RegistryProvider, account: RegistryAccount, claim: DiscoveryClaim, cache: AccountCatalog): boolean {
  return updateRegistry(registry => {
    const live = liveAccount(registry, provider, account);
    if (!live || !holdsClaim(live.target, claim)) return false;
    live.target.modelsCache = cache;
    delete live.target.modelDiscoveryError;
    if (live.target.id === primaryRegistryAccountId(live.current)) publishProviderCache(live.current, cache);
    return true;
  });
}

export function claimPrimaryCatalogDiscovery(provider: RegistryProvider, scheduled: boolean): PrimaryCatalogClaim | undefined {
  return updateRegistry(registry => {
    const live = livePrimaryAccount(registry, provider);
    if (!live) return undefined;
    const claim = scheduled ? claimScheduledDiscovery(live.target, live.current.modelsCache) : claimManualDiscovery(live.target);
    return { accountId: live.target.id, authRef: live.target.authRef, claim };
  });
}

export function publishPrimaryCatalog(provider: RegistryProvider, primary: PrimaryCatalogClaim, catalog: DiscoveredCatalog): boolean {
  return updateRegistry(registry => {
    const live = livePrimaryAccount(registry, provider);
    if (!live || live.target.id !== primary.accountId || live.target.authRef !== primary.authRef) return false;
    if (!holdsClaim(live.target, primary.claim, live.current.modelsCache)) return false;
    publishProviderCache(live.current, { ...catalog, fetchedAt: new Date().toISOString() });
    return true;
  });
}

function recordDiscoveryError(provider: RegistryProvider, account: RegistryAccount, claim: DiscoveryClaim, reason: string): void {
  updateRegistry(registry => {
    const target = liveAccount(registry, provider, account)?.target;
    if (target && holdsClaim(target, claim)) target.modelDiscoveryError = reason;
  });
}

function discoveryFailureReason(error: unknown): string {
  return error instanceof Error ? error.message : 'Account model discovery failed.';
}

async function refreshAccountCatalog(
  provider: RegistryProvider,
  account: RegistryAccount,
  discover: AccountDiscovery,
  scheduled: boolean,
): Promise<CachedModel[]> {
  const claim = claimDiscovery(provider, account, scheduled);
  if (!claim) throw new Error('The account changed before discovery.');
  try {
    const result = await discover(account);
    if (!result.models.length && provider.id !== OPENAI_CHATGPT_PLAN_PROVIDER_ID) {
      throw new Error('The account returned no available models.');
    }
    if (!publishAccountCatalog(provider, account, claim, { ...result, fetchedAt: new Date().toISOString() })) {
      throw new Error('The account changed during discovery. Refresh again.');
    }
    return result.models;
  } catch (error) {
    if (!scheduled) recordDiscoveryError(provider, account, claim, discoveryFailureReason(error));
    throw error;
  }
}

export async function refreshAccountCatalogs(
  provider: RegistryProvider,
  discover: AccountDiscovery,
  scheduled = false,
): Promise<RefreshProviderResult> {
  const accountResults: NonNullable<RefreshProviderResult['accountResults']> = [];
  const liveModels = new Set<string>();
  for (const account of (provider.accounts ?? []).filter(item => item.enabled)) {
    try {
      const models = await refreshAccountCatalog(provider, account, discover, scheduled);
      models.forEach(model => liveModels.add(model.id));
      accountResults.push({ accountId: account.id, ok: true });
    } catch (error) {
      accountResults.push({ accountId: account.id, ok: false, reason: discoveryFailureReason(error) });
    }
  }
  const ok = accountResults.some(result => result.ok);
  return { id: provider.id, name: provider.name, ok, modelSource: ok ? 'live' : 'cache',
    modelCount: liveModels.size, accountResults,
    ...(accountResults.some(result => !result.ok) ? { reason: 'Some account catalogs are unavailable. Refresh or sign in again for the affected accounts.' } : {}),
  };
}
