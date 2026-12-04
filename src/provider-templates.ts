import { AGY_AGENT_TYPE_HEADER, AGY_PROVIDER_ID, AGY_SESSION_HEADER } from './antigravity-cli/types.js';
import { OPENAI_CHATGPT_PLAN_BASE_URL, OPENAI_CHATGPT_PLAN_PROVIDER_ID } from './constants.js';
import { OPENCODE_ZEN_BASE_URL, openCodeZenCredentialNotice, openCodeZenHeaders } from './opencode-zen.js';
import { openCodeZenModelCatalog } from './registry/opencode-zen-models.js';
import type { CachedModel } from './registry/types.js';

export type ProviderAuthType = 'api' | 'oauth' | 'none';
export type ProviderModelSource = 'api-list' | 'static-seed' | 'manual-only';

export interface ProviderModelCatalog {
  url: string;
  parseModels: (body: unknown) => CachedModel[];
  headers?: (headers: HeadersInit) => Record<string, string>;
}

export interface ProviderTemplate {
  id: string;
  name: string;
  authType: ProviderAuthType;
  npm: string;
  defaultBaseUrl?: string;
  modelsPath?: string;
  signupUrl?: string;
  urlPlaceholder?: string;
  urlPrompt?: string;
  apiKeyOptional?: boolean;
  anonymousFreeModels?: boolean;
  freeOnly?: boolean;
  maxDispatches?: number;
  sdkMaxRetries?: number;
  requiresSdkChatCompletions?: boolean;
  sessionHeaders?: (sessionId: string, agentType?: string) => Record<string, string>;
  modelCatalog?: (baseUrl: string) => ProviderModelCatalog | undefined;
  credentialNotice?: (baseUrl: string | undefined, apiKey: string | null) => string | undefined;

  skipKeyVerification?: boolean;

  headers?: Record<string, string>;
  workspaceHeader?: string;
  modelSource: ProviderModelSource;
  modelsDevProviderId?: string;
  supplierMetadataUrl?: string;
  supported: boolean;
  addable?: boolean;
  hidden?: boolean;
  unsupportedReason?: string;
}

// Because the id 'anthropic' means subscription traffic, this one differs.
export const ANTHROPIC_API_PROVIDER_ID = 'anthropic-api';

export const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  {
    id: 'antigravity',
    name: 'Google Antigravity (Subscription)',
    authType: 'oauth',
    npm: '@ai-sdk/google',
    defaultBaseUrl: 'https://daily-cloudcode-pa.googleapis.com',
    signupUrl: 'https://antigravity.google',
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: AGY_PROVIDER_ID,
    name: 'Google Antigravity CLI (agy)',
    authType: 'none',
    npm: '@ai-sdk/google',
    defaultBaseUrl: 'https://antigravity.google',
    signupUrl: 'https://antigravity.google',
    sdkMaxRetries: 0,
    sessionHeaders: (sessionId, agentType) => ({
      [AGY_SESSION_HEADER]: sessionId, ...(agentType ? { [AGY_AGENT_TYPE_HEADER]: agentType } : {}),
    }),
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: ANTHROPIC_API_PROVIDER_ID,
    name: 'Anthropic API',
    authType: 'api',
    npm: '@ai-sdk/anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    signupUrl: 'https://platform.claude.com/settings/keys',
    workspaceHeader: 'anthropic-workspace-id',
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    authType: 'api',
    npm: '@ai-sdk/openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    signupUrl: 'https://platform.openai.com/api-keys',
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    authType: 'oauth',
    npm: '@ai-sdk/openai-compatible',
    defaultBaseUrl: 'https://api.githubcopilot.com',
    signupUrl: 'https://github.com/features/copilot',
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: OPENAI_CHATGPT_PLAN_PROVIDER_ID,
    name: 'ChatGPT plan',
    authType: 'oauth',
    npm: '@ai-sdk/openai',
    defaultBaseUrl: OPENAI_CHATGPT_PLAN_BASE_URL,
    signupUrl: 'https://chatgpt.com',
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: 'opencode-go',
    name: 'OpenCode Go (Subscription)',
    authType: 'api',
    npm: '@ai-sdk/openai-compatible',
    defaultBaseUrl: 'https://opencode.ai/zen/go/v1',
    signupUrl: 'https://opencode.ai/auth',
    modelSource: 'api-list',
    modelsDevProviderId: 'opencode-go',
    supplierMetadataUrl: 'https://raw.githubusercontent.com/anomalyco/opencode/dev/services/www/src/docs/content/console/go.mdx',
    supported: true,
  },
  {
    id: 'opencode-zen',
    name: 'OpenCode Zen (Free, experimental)',
    authType: 'api',
    npm: '@ai-sdk/openai-compatible',
    defaultBaseUrl: OPENCODE_ZEN_BASE_URL,
    apiKeyOptional: true,
    anonymousFreeModels: true,
    freeOnly: true,
    maxDispatches: 1,
    sdkMaxRetries: 0,
    requiresSdkChatCompletions: true,
    sessionHeaders: sessionId => openCodeZenHeaders(undefined, sessionId),
    modelCatalog: openCodeZenModelCatalog,
    credentialNotice: openCodeZenCredentialNotice,
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: 'kimi',
    name: 'Kimi (Coding Plan)',
    authType: 'api',
    npm: '@ai-sdk/openai-compatible',
    defaultBaseUrl: 'https://api.kimi.com/coding/v1',
    signupUrl: 'https://kimi.com',
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: 'moonshot',
    name: 'Moonshot (Pay-as-you-go)',
    authType: 'api',
    npm: '@ai-sdk/openai-compatible',
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    signupUrl: 'https://platform.moonshot.ai/console/api-keys',
    modelSource: 'api-list',
    supported: true,
  },
  {
    id: 'zai',
    name: 'z.ai (Coding Plan)',
    authType: 'api',
    npm: '@ai-sdk/openai-compatible',
    defaultBaseUrl: 'https://api.z.ai/api/coding/paas/v4',
    modelsDevProviderId: 'zai-coding-plan',
    signupUrl: 'https://z.ai/manage-apikey/apikey-management',
    modelSource: 'api-list',
    supported: true,
  },
];

export function listSupportedTemplates(): ProviderTemplate[] {
  return PROVIDER_TEMPLATES
    .filter(t => t.supported && t.authType === 'api' && t.addable !== false && !t.hidden)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function listAddableTemplates(configuredIds: Iterable<string> = []): ProviderTemplate[] {
  const configured = new Set(configuredIds);
  return listSupportedTemplates().filter(t => !configured.has(t.id));
}

export function listVisibleOAuthTemplates(configuredIds: Iterable<string> = []): ProviderTemplate[] {
  const configured = new Set(configuredIds);
  return PROVIDER_TEMPLATES
    .filter(t => t.authType === 'oauth' && t.supported && t.addable !== false && !t.hidden && !configured.has(t.id))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getTemplateById(id: string): ProviderTemplate | undefined {
  return PROVIDER_TEMPLATES.find(t => t.id === id);
}

export function filterTemplates(templates: ProviderTemplate[], query: string): ProviderTemplate[] {
  const q = query.trim().toLowerCase();
  if (!q) return templates;
  return templates.filter(
    t =>
      t.id.toLowerCase().includes(q) ||
      t.name.toLowerCase().includes(q) ||
      t.npm.toLowerCase().includes(q),
  );
}
