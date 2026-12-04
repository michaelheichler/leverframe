import { describe, expect, it } from 'vitest';
import { AGY_PROVIDER_ID } from '../src/antigravity-cli/types.js';
import { reasoningEffortForPatch } from '../src/patcher.js';
import type { CachedModel, RegistryProvider } from '../src/registry/types.js';
import { translateRequest } from '../src/sdk-request-translation.js';

const reportedEfforts = ['low', 'xhigh', 'ludicrous'];

const provider: RegistryProvider = {
  id: AGY_PROVIDER_ID, templateId: AGY_PROVIDER_ID, name: 'Antigravity CLI', enabled: true,
  authRef: 'none:anonymous', authType: 'none', api: { npm: '@ai-sdk/google' }, addedAt: '2026-12-01T00:00:00.000Z',
};

function model(efforts: Partial<CachedModel>): CachedModel {
  return { id: 'zz/quasar:9', upstreamModelId: 'zz/quasar:9', name: 'Quasar 9', modelFormat: 'cloud-code', ...efforts };
}

describe('agy efforts in the Claude Code picker', () => {
  // Principle: Prefer output based tests.
  it('offers every effort agy reported with its default', () => {
    const effort = reasoningEffortForPatch(provider, model({
      reasoning: true, supportedReasoningEfforts: reportedEfforts, defaultReasoningEffort: 'ludicrous',
    }));

    expect(effort).toEqual({ levels: ['low', 'xhigh', 'ludicrous'], defaultLevel: 'ludicrous' });
  });

  // Principle: Prefer output based tests.
  it('offers no effort for a model without reported levels', () => {
    const effort = reasoningEffortForPatch(provider, model({}));

    expect(effort).toBeUndefined();
  });
});

describe('agy effort of a request', () => {
  function optionsFor(effort: string) {
    return translateRequest({
      model: 'zz/quasar:9', max_tokens: 100, messages: [{ role: 'user', content: 'Hi' }], output_config: { effort },
    }, '@ai-sdk/google', { reasoningMetadata: {
      providerId: AGY_PROVIDER_ID, upstreamModelId: 'zz/quasar:9', reasoning: true, supportedReasoningEfforts: reportedEfforts,
    } }).providerOptions;
  }

  // Principle: Use a parameterized test for several inputs.
  it.each(reportedEfforts)('passes the reported effort %s to the provider', effort => {
    const options = optionsFor(effort);

    expect(options?.antigravity).toEqual({ effort });
  });

  // Principle: Prefer output based tests.
  it('drops an effort agy did not report', () => {
    const options = optionsFor('medium');

    expect(options?.antigravity).toBeUndefined();
  });
});
