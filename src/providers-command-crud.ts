
import pc from 'picocolors';
import * as p from '@clack/prompts';
import { OPENAI_CHATGPT_PLAN_PROVIDER_ID } from './constants.js';
import {
  formatRegistryAuthLabel,
  fetchBrowsingProviderCatalog,
  resolveProvidersForDisplay,
  type ProviderDisplayEntry,
} from './provider-catalog.js';
import { reportBrowsingCatalogStatus } from './provider-catalog-status.js';
import { runProviderCacheSettings } from './provider-cache-settings.js';
import {
  listAddableTemplates,
  listVisibleOAuthTemplates,
  getTemplateById,
  type ProviderTemplate,
} from './provider-templates.js';
import { addProviderFromTemplate, type AddTemplateResult } from './registry/add-template.js';
import { listAnthropicWorkspaces, type AnthropicWorkspace } from './registry/anthropic-workspaces.js';
import {
  removeProviderFromRegistry,
  toggleProviderEnabled,
} from './registry/crud.js';
import { loadRegistry } from './registry/io.js';
import { isRetiredOpenAiProvider } from './registry/retired-openai.js';
import { reconcilePendingCredentialDeletes } from './registry/credential-lifecycle.js';
import { supportsNativeOAuth } from './oauth/types.js';
import { browseAllModels } from './prompts.js';
import { cachedModelToLocal } from './registry/materialize.js';
import { loadPreferences } from './config.js';
import type { LocalProvider } from './types.js';
import {
  fmtProvider,
  fmtUrl,
  logConnected,
  logKeyStoredUnverified,
  printPanel,
  printProviderDetailPanel,
} from './ui.js';
import { providerLabel } from './providers-command-args.js';
import { runProvidersAuth, runProvidersRefreshModels } from './providers-command-auth.js';
import { runCustomEndpointAddFlow } from './providers-command-custom.js';
import { runAccountManagement, runAccountPoolSettings } from './account-management-prompts.js';
import { formatProviderAccounts } from './account-management.js';
import { addAgyProvider } from './antigravity-cli/register.js';
import { AGY_PROVIDER_ID } from './antigravity-cli/types.js';

export async function runProvidersList(): Promise<number> {
  const entries = await resolveProvidersForDisplay();
  if (entries.length === 0) {
    p.log.info('No providers configured. Run leverframe providers add or leverframe providers auth openai-chatgpt-plan.');
    return 0;
  }

  console.log('');
  for (const entry of entries) {
    const status = entry.enabled ? pc.green('●') : pc.dim('○');
    console.log(
      `  ${status} ${pc.bold(entry.name)} ${pc.dim(`(${entry.id})`)} — `
      + `${entry.modelCount} model${entry.modelCount === 1 ? '' : 's'}, auth: ${entry.authLabel}`,
    );
  }
  console.log('');
  return 0;
}

const WORKSPACE_GUIDANCE = 'This key needs a workspace. Create a workspace at https://platform.claude.com/settings/workspaces, '
  + 'or create a regular API key (sk-ant-api03-...) that needs no workspace ID.';

async function promptWorkspaceHeaders(
  template: ProviderTemplate,
  apiKey: string,
): Promise<Record<string, string> | undefined | null> {
  const header = template.workspaceHeader;
  if (!header) return undefined;
  const listing = await listAnthropicWorkspaces(template.defaultBaseUrl ?? 'https://api.anthropic.com', apiKey);
  const workspaces = listing.ok ? listing.workspaces : [];
  const workspaceId = workspaces.length > 0
    ? await chooseWorkspace(workspaces)
    : await askWorkspaceId(listing.ok);
  if (workspaceId === null) return null;
  return workspaceId ? { [header]: workspaceId } : undefined;
}

async function chooseWorkspace(workspaces: AnthropicWorkspace[]): Promise<string | null> {
  if (workspaces.length === 1) {
    const [only] = workspaces as [AnthropicWorkspace];
    p.log.info(`Using workspace ${only.name} (${only.id}).`);
    return only.id;
  }
  const choice = await p.select({
    message: 'Which workspace should this key use?',
    options: [
      ...workspaces.map(workspace => ({ value: workspace.id, label: workspace.name, hint: workspace.id })),
      { value: '', label: 'No workspace', hint: 'the key is scoped to one workspace' },
    ],
  });
  return p.isCancel(choice) ? null : String(choice);
}

async function askWorkspaceId(listed: boolean): Promise<string | null> {
  if (listed) p.log.info('No workspaces found in this organization.');
  const input = await p.text({
    message: 'Workspace ID (press Enter if the key is scoped to one workspace):',
    placeholder: 'wrkspc_...',
  });
  return p.isCancel(input) ? null : String(input ?? '').trim();
}

async function runTemplateAddFlow(templateId: string): Promise<number> {
  const registry = loadRegistry();
  const configuredIds = registry.providers.map(p => p.id);
  const template = listAddableTemplates(configuredIds).find(t => t.id === templateId)
    ?? getTemplateById(templateId);
  if (!template || template.authType !== 'api') {
    p.log.error(`Unknown API template: ${templateId}`);
    return 1;
  }
  if (configuredIds.includes(template.id)) {
    p.log.info(`${template.name} is already configured.`);
    return 0;
  }

  if (template.signupUrl) {
    printPanel(fmtProvider(template.name), [
      `${pc.white('Get an API key at:')} ${fmtUrl(template.signupUrl)}`,
    ]);
  }

  const anonymous = template.apiKeyOptional && template.anonymousFreeModels;
  const apiKeyInput = anonymous ? '' : await p.password({
    message: `Paste your ${template.name} API key:`,
    validate: val => val.trim() ? undefined : 'Key cannot be empty',
  });
  if (p.isCancel(apiKeyInput)) {
    p.cancel('Cancelled.');
    return 0;
  }

  const apiKey = String(apiKeyInput).trim();
  const headers = await promptWorkspaceHeaders(template, apiKey);
  if (headers === null) {
    p.cancel('Cancelled.');
    return 0;
  }

  const spinner = p.spinner();
  spinner.start(template.skipKeyVerification
    ? `Saving ${template.name} API key...`
    : `Testing connection to ${template.name}...`);
  const result = await addProviderFromTemplate(template, apiKey, { headers });
  spinner.stop('');
  return reportTemplateAddResult(template.name, result);
}

async function runAgyAddFlow(): Promise<number> {
  const spinner = p.spinner();
  spinner.start('Reading models from agy...');
  try {
    const { modelCount } = await addAgyProvider();
    spinner.stop('');
    logConnected('Google Antigravity CLI', modelCount);
    return 0;
  } catch (error) {
    spinner.stop('');
    p.log.error(error instanceof Error ? error.message : 'Could not add the Antigravity CLI.');
    return 1;
  }
}

function reportTemplateAddResult(name: string, result: AddTemplateResult): number {
  if (!result.added) {
    p.log.error(result.error ?? 'Could not add provider.');
    if (result.hint) p.log.info(result.hint);
    if (result.hint?.includes('anthropic-workspace-id')) p.log.info(WORKSPACE_GUIDANCE);
    return 1;
  }
  if (result.keyVerified === false) {
    logKeyStoredUnverified(name, result.modelCount ?? 0);
    if (result.hint) p.log.info(result.hint);
  } else {
    logConnected(name, result.modelCount ?? 0);
  }
  return 0;
}

interface AddMenuItem {
  value: string;
  label: string;
  hint?: string;
}

function buildProvidersAddOptions(providers: import('./registry/types.js').RegistryProvider[]): AddMenuItem[] {
  const configured = new Set(providers.map(provider => provider.id));
  const options: AddMenuItem[] = [];

  for (const provider of providers) {
    if (isRetiredOpenAiProvider(provider) || provider.id === AGY_PROVIDER_ID) continue;
    options.push({
      value: `account:${provider.id}`,
      label: `${provider.name}: add or manage accounts`,
      hint: provider.authType === 'oauth' ? 'Sign in to another account'
        : provider.authType === 'none' ? 'Add a named configuration' : 'Add another API key',
    });
  }

  const oauthTemplates = listVisibleOAuthTemplates(configured);
  for (const tpl of oauthTemplates) {
    options.push({
      value: `oauth:${tpl.id}`,
      label: tpl.id === OPENAI_CHATGPT_PLAN_PROVIDER_ID ? 'ChatGPT plan (Codex device code)' : `Sign in with ${tpl.name} (OAuth)`,
      hint: tpl.id === 'antigravity' ? 'Browser sign-in, no API key needed' : 'OAuth device code, no API key needed',
    });
  }

  if (!configured.has(AGY_PROVIDER_ID)) {
    options.push({ value: 'agy', label: 'Google Antigravity CLI (agy)', hint: 'Uses your agy sign-in, agy runs its own tools with all permissions' });
  }

  const apiTemplates = listAddableTemplates(configured);
  for (const tpl of apiTemplates) {
    options.push({
      value: `api:${tpl.id}`,
      label: tpl.anonymousFreeModels ? tpl.name : `${tpl.name} API key`,
      hint: tpl.anonymousFreeModels ? 'Free models, no API key' : tpl.signupUrl ?? undefined,
    });
  }

  options.push({ value: 'custom:openai', label: 'Custom OpenAI-compatible endpoint', hint: 'Your own base URL and authentication' });
  return options;
}

export async function runProvidersAdd(): Promise<number> {
  const registry = loadRegistry();
  const options = buildProvidersAddOptions(registry.providers);

  const choice = await p.select({ message: 'Add a provider', options });
  if (p.isCancel(choice)) {
    p.cancel('Cancelled.');
    return 0;
  }

  if (choice === 'custom:openai') return runCustomEndpointAddFlow();
  if (choice.startsWith('account:')) {
    await runAccountManagement(choice.slice('account:'.length));
    return 0;
  }
  if (choice === 'agy') return runAgyAddFlow();
  if (choice.startsWith('oauth:')) return runProvidersAuth(choice.slice('oauth:'.length));
  if (choice.startsWith('api:')) return runTemplateAddFlow(choice.slice('api:'.length));
  return 0;
}

export async function runProvidersRemove(id: string, interactive = false): Promise<number> {
  const registry = loadRegistry();
  const provider = registry.providers.find(pr => pr.id === id);
  if (!provider) {
    p.log.error(`Provider not found: ${id}`);
    return 1;
  }

  if (interactive) {
    const confirm = await p.confirm({
      message: `Remove ${provider.name} (${id})?`,
      initialValue: false,
    });
    if (p.isCancel(confirm) || !confirm) {
      p.cancel('Cancelled.');
      return 0;
    }
  }

  const result = await removeProviderFromRegistry(id);
  if (!result.removed) {
    p.log.error(result.error ?? `Could not remove ${id}`);
    return 1;
  }

  p.log.success(`Removed ${result.name ?? id}.`);
  if (result.credentialDeleted) {
    p.log.info('Provider API key removed from credential storage.');
  }
  if (result.error) p.log.warn(result.error);
  return 0;
}

export function providerHubChoiceValue(entry: ProviderDisplayEntry): string {
  return `provider:${entry.id}`;
}

async function browseProvider(id: string, provider: import('./registry/types.js').RegistryProvider): Promise<void> {
  if (provider.enabled) {
    const spinner = p.spinner();
    spinner.start(`Refreshing models for ${provider.name}...`);
    let catalog: Awaited<ReturnType<typeof fetchBrowsingProviderCatalog>>;
    try {
      catalog = await fetchBrowsingProviderCatalog();
    } catch (error) {
      p.log.error(`Could not load provider models: ${error instanceof Error ? error.message : String(error)}`);
      return;
    } finally {
      spinner.stop('');
    }
    reportBrowsingCatalogStatus(catalog.statuses.filter(status => status.providerId === id));
    const localProvider = catalog.providers.find(candidate => candidate.id === id);
    if (localProvider) await browseAllModels(localProvider, loadPreferences());
    else p.log.warn(`No models available for ${provider.name}.`);
    return;
  }
  p.log.warn(`${provider.name} is disabled. Showing cached models without refreshing. Last fetched: ${provider.modelsCache?.fetchedAt ?? 'unknown'}.`);
  const localModels = (provider.modelsCache?.models ?? [])
    .map(m => cachedModelToLocal(m, provider))
    .filter((m): m is NonNullable<typeof m> => m !== null);
  const localProvider: LocalProvider = { id: provider.id, name: provider.name, apiKey: '', models: localModels };
  await browseAllModels(localProvider, loadPreferences());
}

function providerDetailOptions(provider: import('./registry/types.js').RegistryProvider): AddMenuItem[] {
  if (isRetiredOpenAiProvider(provider)) return [
    { value: 'remove', label: 'Remove retired provider' },
    { value: 'back', label: 'Back' },
  ];
  const id = provider.id;
  const modelCount = provider.modelsCache?.models.length ?? 0;
  const detailOptions: Array<{ value: string; label: string; hint?: string }> = [];
  detailOptions.push({ value: 'accounts', label: 'Manage accounts' });
  if (provider.enabled || modelCount > 0) {
    detailOptions.push({
      value: 'browse',
      label: 'Browse models',
      hint: provider.enabled ? 'Refresh and browse available models' : 'Browse cached models (provider disabled)',
    });
  }
  detailOptions.push({
    value: 'refresh',
    label: 'Refresh model list',
    hint: 'Fetch latest models from the provider API',
  });
  if (supportsNativeOAuth(id) || provider.authType === 'oauth') {
    detailOptions.push({
      value: 'auth',
      label: 'Sign in again (OAuth)',
      hint: 'Refresh OAuth tokens or switch accounts',
    });
  }
  detailOptions.push(
    {
      value: 'toggle',
      label: provider.enabled ? 'Disable provider' : 'Enable provider',
      hint: provider.enabled ? 'Hide from leverframe claude picker' : 'Show in leverframe claude picker',
    },
    { value: 'remove', label: 'Remove provider', hint: 'Delete from registry and credential storage when safe' },
    { value: 'back', label: 'Back', hint: '' },
  );
  return detailOptions;
}

async function runProviderDetail(id: string): Promise<'back' | 'removed'> {
  const registry = loadRegistry();
  const provider = registry.providers.find(pr => pr.id === id);
  if (!provider) return 'back';
  const modelCount = provider.modelsCache?.models.length ?? 0;
  const authLabel = formatRegistryAuthLabel(provider);
  if (isRetiredOpenAiProvider(provider)) {
    printProviderDetailPanel(provider.name, 0, 'Retired', 'Run leverframe providers auth openai-chatgpt-plan to sign in.');
  } else {
    printProviderDetailPanel(provider.name, modelCount, authLabel, provider.modelDiscoveryError?.reason);
    for (const line of formatProviderAccounts(provider)) p.log.info(line);
  }

  const action = await p.select({
    message: 'What would you like to do?',
    options: providerDetailOptions(provider),
  });
  if (p.isCancel(action) || action === 'back') return 'back';

  if (action === 'accounts') {
    await runAccountManagement(id);
    return 'back';
  }

  if (action === 'browse') {
    await browseProvider(id, provider);
    return 'back';
  }

  if (action === 'refresh') {
    await runProvidersRefreshModels(id);
    return 'back';
  }

  if (action === 'auth') {
    await runProvidersAuth(id);
    return 'back';
  }

  if (action === 'toggle') {
    try {
      const result = toggleProviderEnabled(id);
      if (result.toggled) {
        p.log.success(`${provider.name} ${result.enabled ? 'enabled' : 'disabled'}.`);
      }
      return 'back';
    } finally {
      await reconcilePendingCredentialDeletes(message => p.log.warn(message));
    }
  }

  const code = await runProvidersRemove(id, true);
  return code === 0 ? 'removed' : 'back';
}

export async function runProvidersHub(): Promise<number> {
  while (true) {
    const entries = await resolveProvidersForDisplay();
    const options: Array<{ value: string; label: string; hint?: string }> = [
      { value: 'add', label: pc.bold('+ Add a provider'), hint: '' },
      { value: 'pool-settings', label: 'Account pool settings', hint: '' },
    ];
    if (entries.some(entry => entry.enabled)) options.push({ value: 'cache-settings', label: 'Cache settings' });

    for (const entry of entries) {
      const hint = entry.id;
      const value = providerHubChoiceValue(entry);
      options.push({
        value,
        label: providerLabel(entry.name, entry.modelCount, entry.enabled),
        hint,
      });
    }

    if (entries.length > 0) {
      options.push({ value: 'refresh-all', label: '↺ Refresh all models', hint: 'Update model lists for all providers' });
    }
    options.push({ value: 'done', label: 'Done', hint: '' });

    const choice = await p.select({
      message: entries.length > 0 ? 'Your providers' : 'Get started',
      options,
    });
    if (p.isCancel(choice) || choice === 'done') {
      return 0;
    }
    if (choice === 'add') {
      await runProvidersAdd();
      continue;
    }
    if (choice === 'pool-settings') {
      await runAccountPoolSettings();
      continue;
    }
    if (choice === 'cache-settings') {
      await runProviderCacheSettings(entries);
      continue;
    }
    if (choice === 'refresh-all') {
      await runProvidersRefreshModels();
      continue;
    }
    if (typeof choice === 'string' && choice.startsWith('provider:')) {
      const id = choice.slice('provider:'.length);
      const outcome = await runProviderDetail(id);
      if (outcome === 'removed') continue;
    }
  }
}
