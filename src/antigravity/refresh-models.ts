import { claimPrimaryCatalogDiscovery, publishPrimaryCatalog } from '../registry/account-catalogs.js';
import { skipWithCachedModels } from '../registry/refresh-credentials.js';
import type { RegistryProvider } from '../registry/types.js';
import type { RefreshProviderResult } from '../registry/refresh-models.js';
import { resolveAntigravityAuth } from './auth.js';
import { fetchAntigravityModels } from './models.js';
import { AntigravityError } from './types.js';

async function discoverAntigravityCatalog() {
  const auth = await resolveAntigravityAuth();
  const models = await fetchAntigravityModels(auth);
  const latestAuth = await resolveAntigravityAuth(auth.accountId);
  if (latestAuth.projectId !== auth.projectId) {
    throw new AntigravityError('Antigravity project changed during model discovery. Retry refresh.', 409);
  }
  return { models, oauthAccountId: auth.accountId };
}

export async function refreshAntigravityProviderModels(
  provider: RegistryProvider | undefined,
  scheduled = false,
): Promise<RefreshProviderResult> {
  const identity = { id: 'antigravity', name: provider?.name ?? 'Google Antigravity' };
  if (!provider?.enabled || provider.authType !== 'oauth') {
    return { ...identity, ok: false, reason: 'Antigravity requires an enabled subscription OAuth provider.' };
  }
  try {
    const primary = claimPrimaryCatalogDiscovery(provider, scheduled);
    if (!primary) return { ...identity, ok: false, reason: 'The Antigravity subscription account is unavailable. Sign in again.' };
    const catalog = await discoverAntigravityCatalog();
    if (publishPrimaryCatalog(provider, primary, catalog)) {
      return { ...identity, ok: true, modelSource: 'live', modelCount: catalog.models.length };
    }
    return scheduled
      ? { ...skipWithCachedModels(provider, 'The provider changed during scheduled discovery.'), modelSource: 'cache' }
      : { ...identity, ok: false, reason: 'Antigravity changed during model discovery. Retry refresh.' };
  } catch (error) {
    return { ...identity, ok: false, reason: error instanceof AntigravityError ? error.message : 'Antigravity model discovery failed.' };
  }
}
