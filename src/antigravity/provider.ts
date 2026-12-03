import { createGoogle } from '@ai-sdk/google';
import type { LanguageModelV4Prompt, LanguageModelV4Usage, SharedV4ProviderMetadata } from '@ai-sdk/provider';
import { wrapLanguageModel, type LanguageModel } from 'ai';
import { resolveAntigravityAuth } from './auth.js';
import { createAntigravityFetch } from './backend.js';
import { ANTIGRAVITY_ORIGIN, ANTIGRAVITY_EFFORT_HEADER, AntigravityError } from './types.js';

function withReportedCacheUsage<T extends {
  usage: LanguageModelV4Usage;
  providerMetadata?: SharedV4ProviderMetadata;
}>(result: T): T {
  const { usage, providerMetadata } = result;
  const inputTokens = usage.raw?.cachedContentTokenCount == null
    ? { ...usage.inputTokens, noCache: undefined, cacheRead: undefined } : usage.inputTokens;
  const totalInputTokens = usage.raw?.promptTokenCount;
  if (typeof totalInputTokens !== 'number' || !Number.isSafeInteger(totalInputTokens) || totalInputTokens < 0) {
    return { ...result, usage: { ...usage, inputTokens } };
  }
  return {
    ...result,
    usage: { ...usage, inputTokens },
    providerMetadata: {
      ...providerMetadata,
      leverframeCacheUsage: { ...providerMetadata?.leverframeCacheUsage, totalInputTokens },
    },
  };
}

/** Because Google caches by prefix and only accepts leading system messages. */
function lateSystemAsReminders(prompt: LanguageModelV4Prompt): LanguageModelV4Prompt {
  const conversationStart = prompt.findIndex(message => message.role !== 'system');
  return prompt.map((message, index) => message.role !== 'system' || conversationStart < 0 || index < conversationStart
    ? message
    : { role: 'user', content: [{ type: 'text', text: `<system-reminder>\n${message.content}\n</system-reminder>` }] });
}

export function createAntigravityLanguageModel(input: {
  modelId: string;
  expectedAccountId: string;
  registryAccountId?: string;
  fetchImpl?: typeof fetch;
}): LanguageModel {
  if (!input.expectedAccountId) throw new AntigravityError('Antigravity requires a subscription account.', 401);
  const model = createGoogle({
    apiKey: '', baseURL: `${ANTIGRAVITY_ORIGIN}/v1beta`,
    fetch: createAntigravityFetch({
      fetchImpl: input.fetchImpl,
      registryAccountId: input.registryAccountId,
      resolveAuth: async () => {
        const auth = await resolveAntigravityAuth(input.expectedAccountId, { registryAccountId: input.registryAccountId });
        if (auth.accountId !== input.expectedAccountId) throw new AntigravityError('Antigravity account changed. Select a model again.', 409);
        return auth;
      },
    }),
  })(input.modelId);
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      transformParams: async ({ params }) => {
        const effort = params.providerOptions?.antigravity?.effort;
        if (effort !== undefined && (typeof effort !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(effort))) {
          throw new AntigravityError('Antigravity effort is invalid.', 400);
        }
        return {
          ...params,
          ...(typeof effort === 'string' ? { headers: { ...params.headers, [ANTIGRAVITY_EFFORT_HEADER]: effort } } : {}),
          prompt: lateSystemAsReminders(params.prompt),
        };
      },
      wrapGenerate: async ({ doGenerate }) => withReportedCacheUsage(await doGenerate()),
      wrapStream: async ({ doStream }) => {
        const result = await doStream();
        return { ...result, stream: result.stream.pipeThrough(new TransformStream({
          transform(part, controller) {
            controller.enqueue(part.type === 'finish' ? withReportedCacheUsage(part) : part);
          },
        })) };
      },
    },
  });
}
