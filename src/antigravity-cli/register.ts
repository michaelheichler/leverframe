import { getTemplateById } from '../provider-templates.js';
import { updateRegistry } from '../registry/io.js';
import { skipWithCachedModels } from '../registry/refresh-credentials.js';
import type { RefreshProviderResult } from '../registry/refresh-models.js';
import type { CachedModel, RegistryProvider } from '../registry/types.js';
import { fetchAgyModels } from './process.js';
import { AGY_PROVIDER_ID, AgyError } from './types.js';

type DiscoverModels = () => Promise<CachedModel[]>;

function failureReason(error: unknown): string {
  return error instanceof AgyError ? error.message : 'agy model discovery failed.';
}

export async function addAgyProvider(discover: DiscoverModels = fetchAgyModels): Promise<{ modelCount: number }> {
  const template = getTemplateById(AGY_PROVIDER_ID);
  if (!template) throw new AgyError('The Antigravity CLI template is missing.');
  const models = await discover();
  const now = new Date().toISOString();
  updateRegistry(registry => {
    if (registry.providers.some(provider => provider.id === AGY_PROVIDER_ID)) throw new AgyError(`${template.name} is already configured.`);
    registry.providers.push({
      id: AGY_PROVIDER_ID, templateId: AGY_PROVIDER_ID, name: template.name, enabled: true,
      authRef: 'none:anonymous', authType: 'none', api: { npm: template.npm, url: template.defaultBaseUrl ?? '' },
      addedAt: now, refreshedAt: now, modelsCache: { fetchedAt: now, models },
    });
  });
  return { modelCount: models.length };
}

export async function refreshAgyProviderModels(provider: RegistryProvider | undefined, scheduled = false,
  discover: DiscoverModels = fetchAgyModels): Promise<RefreshProviderResult> {
  const identity = { id: AGY_PROVIDER_ID, name: provider?.name ?? 'Antigravity CLI' };
  if (!provider?.enabled) return { ...identity, ok: false, reason: 'The Antigravity CLI provider is not enabled.' };
  try {
    const models = await discover();
    const published = updateRegistry(registry => {
      const current = registry.providers.find(item => item.id === AGY_PROVIDER_ID && item.enabled);
      if (!current || (scheduled && current.modelsCache?.fetchedAt !== provider.modelsCache?.fetchedAt)) return false;
      const fetchedAt = new Date().toISOString();
      current.modelsCache = { fetchedAt, models };
      current.refreshedAt = fetchedAt;
      return true;
    });
    if (published) return { ...identity, ok: true, modelSource: 'live', modelCount: models.length };
    return { ...skipWithCachedModels(provider, 'The provider changed during discovery.'), modelSource: 'cache' };
  } catch (error) {
    return { ...identity, ok: false, reason: failureReason(error) };
  }
}
