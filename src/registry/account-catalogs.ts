import { updateRegistry } from './io.js';
import { OPENAI_CHATGPT_PLAN_PROVIDER_ID } from '../constants.js';
import type { CachedModel, ProviderRegistry, RegistryAccount, RegistryProvider } from './types.js';
import type { RefreshProviderResult } from './refresh-models.js';
import { randomUUID } from 'node:crypto';
import { primaryRegistryAccountId } from './account-cache.js';

type AccountDiscovery = (account: RegistryAccount) => Promise<{ models: CachedModel[]; oauthAccountId?: string }>;
type AccountCatalog = Awaited<ReturnType<AccountDiscovery>> & { fetchedAt: string };

type DiscoveryClaim =
  | { kind: 'manual'; generation: string }
  | { kind: 'scheduled'; generation?: string; fetchedAt?: string };

function liveAccount(registry: ProviderRegistry, provider: RegistryProvider, account: RegistryAccount) {
  const current = registry.providers.find(item => item.id === provider.id && item.enabled);
  const target = current?.accounts?.find(item => item.id === account.id && item.enabled && item.authRef === account.authRef);
  return current && target ? { current, target } : undefined;
}

function holdsClaim(target: RegistryAccount, claim: DiscoveryClaim): boolean {
  if (target.modelDiscoveryGeneration !== claim.generation) return false;
  return claim.kind === 'manual' || target.modelsCache?.fetchedAt === claim.fetchedAt;
}

function claimManualDiscovery(target: RegistryAccount): DiscoveryClaim {
  const generation = randomUUID();
  target.modelDiscoveryGeneration = generation;
  return { kind: 'manual', generation };
}

function claimScheduledDiscovery(target: RegistryAccount): DiscoveryClaim {
  return { kind: 'scheduled', generation: target.modelDiscoveryGeneration, fetchedAt: target.modelsCache?.fetchedAt };
}

function claimDiscovery(provider: RegistryProvider, account: RegistryAccount, scheduled: boolean): DiscoveryClaim | undefined {
  return updateRegistry(registry => {
    const target = liveAccount(registry, provider, account)?.target;
    if (!target) return undefined;
    return scheduled ? claimScheduledDiscovery(target) : claimManualDiscovery(target);
  });
}

function publishAccountCatalog(provider: RegistryProvider, account: RegistryAccount, claim: DiscoveryClaim, cache: AccountCatalog): boolean {
  return updateRegistry(registry => {
    const live = liveAccount(registry, provider, account);
    if (!live || !holdsClaim(live.target, claim)) return false;
    live.target.modelsCache = cache;
    delete live.target.modelDiscoveryError;
    if (live.target.id === primaryRegistryAccountId(live.current)) {
      live.current.modelsCache = cache;
      live.current.refreshedAt = cache.fetchedAt;
      delete live.current.modelDiscoveryError;
    }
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
