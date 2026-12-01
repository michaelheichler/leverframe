import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchAntigravityModels } from '../src/antigravity/models.js';
import { cachedModelToLocal } from '../src/registry/materialize.js';
import { reasoningEffortForPatch } from '../src/patcher.js';
import type { CachedModel, RegistryProvider } from '../src/registry/types.js';

beforeEach(() => vi.stubEnv('LEVERFRAME_ANTIGRAVITY_VERSION', '7.41.2'));
afterEach(() => vi.unstubAllEnvs());

function account() {
  return { accessToken: 'fixture-access', accountId: 'fixture-account', projectId: 'fixture-project' };
}

function catalog(models: Record<string, unknown>, groupedModels?: Record<string, unknown>): typeof fetch {
  return async () => Response.json({ models, groupedModels });
}

function provider(): RegistryProvider {
  return {
    id: 'antigravity', templateId: 'antigravity', name: 'Antigravity', enabled: true,
    authType: 'oauth', authRef: 'fixture-auth', addedAt: '2026-12-01T00:00:00Z',
    api: { npm: '@ai-sdk/google', url: 'https://daily-cloudcode-pa.googleapis.com' },
  };
}

// Principle: Prefer output based tests.
it('preserves reported capabilities for a previously unknown model', async () => {
  const fetchImpl = catalog({
    'gemini-future-xhigh': {
      apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', displayName: 'Future model',
      supportsThinking: true, supportsImages: true, supportsVideo: false, thinkingLevel: 100,
      supportedMimeTypes: { 'image/png': true, 'video/mp4': false, 'application/pdf': true },
      supportedParameters: ['tools', 'tool_choice'], maxTokens: 765_432, maxOutputTokens: 23_456,
    },
  });

  const models = await fetchAntigravityModels(account(), { fetchImpl });

  expect(models).toEqual([expect.objectContaining({
    id: 'gemini-future-xhigh', upstreamModelId: 'gemini-future-xhigh', name: 'Future model',
    reasoning: true, vision: true, video: false, thinkingLevel: 100,
    supportedMimeTypes: expect.arrayContaining(['image/png', 'application/pdf']),
    supportedParameters: ['tools', 'tool_choice'], contextWindow: 765_432, outputTokenLimit: 23_456,
  })]);
  expect(models[0]).not.toHaveProperty('supportedReasoningEfforts');
  expect(models[0]).not.toHaveProperty('defaultReasoningEffort');
  expect(models[0]).not.toMatchObject({ supportedMimeTypes: expect.arrayContaining(['video/mp4']) });
});

// Principle: Prefer output based tests.
it('keeps absent reasoning and tool capabilities unknown despite a familiar suffix', async () => {
  const fetchImpl = catalog({ 'gemini-future-high': { apiProvider: 'API_PROVIDER_GOOGLE_GEMINI' } });

  const models = await fetchAntigravityModels(account(), { fetchImpl });

  expect(models).toHaveLength(1);
  expect(models[0]).not.toHaveProperty('reasoning');
  expect(models[0]).not.toHaveProperty('supportedReasoningEfforts');
  expect(models[0]).not.toHaveProperty('defaultReasoningEffort');
  expect(models[0]).not.toHaveProperty('supportedParameters');
});

// Principle: A test must verify what the code does for its client, never how it does it.
it('advertises every available provider group tier and keeps the selected tier default', async () => {
  const fetchImpl = catalog({
    'gemini-future-xhigh': { supportsThinking: true, thinkingLevel: 100 },
    'gemini-future-low': { supportsThinking: true, thinkingLevel: 1 },
    'gemini-future-high': { supportsThinking: true, disabled: true },
  }, {
    'gemini-future': { supportedThinkingLevels: [
      { thinkingSuffix: 'low', thinkingDisplayName: 'Low' },
      { thinkingSuffix: 'xhigh', thinkingDisplayName: 'Extra High' },
      { thinkingSuffix: 'high', thinkingDisplayName: 'High' },
      { thinkingSuffix: 'medium', thinkingDisplayName: 'Medium' },
    ] },
  });

  const models = await fetchAntigravityModels(account(), { fetchImpl });

  expect(models).toEqual([
    expect.objectContaining({
      id: 'gemini-future-xhigh', supportedReasoningEfforts: ['low', 'xhigh'], defaultReasoningEffort: 'xhigh', thinkingLevel: 100,
      reasoningModelIds: { low: 'gemini-future-low', xhigh: 'gemini-future-xhigh' },
    }),
    expect.objectContaining({
      id: 'gemini-future-low', supportedReasoningEfforts: ['low', 'xhigh'], defaultReasoningEffort: 'low', thinkingLevel: 1,
      reasoningModelIds: { low: 'gemini-future-low', xhigh: 'gemini-future-xhigh' },
    }),
  ]);
});

// Principle: Prefer output based tests.
it('retains explicit false capabilities instead of inferring support from the model name', async () => {
  const fetchImpl = catalog({
    'gemini-future-high': { supportsThinking: false, supportsImages: false, supportsVideo: false },
  });

  const models = await fetchAntigravityModels(account(), { fetchImpl });

  expect(models).toEqual([expect.objectContaining({ reasoning: false, vision: false, video: false })]);
});

// Principle: Prefer output based tests.
it('excludes disabled and internal models from the selectable catalog', async () => {
  const fetchImpl = catalog({
    'gemini-active': { supportsThinking: true },
    'gemini-disabled': { disabled: true },
    'gemini-internal': { isInternal: true },
  });

  const models = await fetchAntigravityModels(account(), { fetchImpl });

  expect(models.map(model => model.id)).toEqual(['gemini-active']);
});

// Principle: Prefer output based tests.
it('carries reported media and reasoning capabilities into the local model catalog', () => {
  const cached: CachedModel & { video: boolean; supportedMimeTypes: string[]; thinkingLevel: number } = {
    id: 'gemini-future-xhigh', upstreamModelId: 'gemini-future-xhigh', name: 'Future model',
    modelFormat: 'cloud-code', npm: '@ai-sdk/google',
    reasoning: true, vision: true, video: false, supportedMimeTypes: ['image/png', 'application/pdf'], thinkingLevel: 100,
  };

  const model = cachedModelToLocal(cached, provider());

  expect(model).toMatchObject({
    reasoning: true, vision: true, video: false, supportedMimeTypes: ['image/png', 'application/pdf'], thinkingLevel: 100,
    modalities: ['text', 'image'],
  });
});

// Principle: Prefer output based tests.
it.each(['low', 'xhigh'])('preserves the provider-reported fixed reasoning tier %s in the login patch', effort => {
  const model: CachedModel = {
    id: 'gemini-fixture-tier', upstreamModelId: 'gemini-fixture-tier', name: 'Fixture model',
    modelFormat: 'cloud-code', npm: '@ai-sdk/google', reasoning: true,
    supportedReasoningEfforts: [effort], defaultReasoningEffort: effort,
  };

  const patchEffort = reasoningEffortForPatch(provider(), model);

  expect(patchEffort).toEqual({ levels: [effort], defaultLevel: effort });
});
