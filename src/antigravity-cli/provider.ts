import { createHash, randomUUID } from 'node:crypto';
import type {
  LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4Content, LanguageModelV4GenerateResult, LanguageModelV4StreamPart,
} from '@ai-sdk/provider';
import { compatibleAntigravityInstructionText } from '../antigravity/instructions.js';
import { AntigravityError } from '../antigravity/types.js';
import { leadingInstructions, nextAgyTurn } from './history.js';
import { AgyThreads } from './threads.js';
import {
  AGY_AGENT_TYPE_HEADER, AGY_AUTH_REQUIRED_CODE, AGY_PROVIDER_ID, AGY_SESSION_HEADER, AGY_SIGN_IN_MESSAGE, AgyError,
} from './types.js';
import { AgyTurnStream } from './updates.js';

const WORKING_DIRECTORY = /^[\t ]*-?[\t ]*Primary working directory:[\t ]*(\S.*?)[\t ]*$/m;
const sharedThreads = new AgyThreads();
process.once('exit', () => sharedThreads.stopAll());

// Because two sessions without an id could share instructions and first input.
function threadKey(options: LanguageModelV4CallOptions, instructions: string): string | undefined {
  const session = options.headers?.[AGY_SESSION_HEADER];
  if (!session) return undefined;
  const firstInput = options.prompt.find(message => message.role === 'user');
  return createHash('sha256').update(JSON.stringify([session, instructions, firstInput?.content ?? ''])).digest('hex');
}

// Because Claude Code marks subagent, compaction and side calls apart from 'main'.
function keepsAgyWarm(options: LanguageModelV4CallOptions): boolean {
  const agentType = options.headers?.[AGY_AGENT_TYPE_HEADER];
  return !agentType || agentType === 'main';
}

function requestedEffort(options: LanguageModelV4CallOptions): string | undefined {
  const effort = options.providerOptions?.antigravity?.effort;
  return typeof effort === 'string' && effort ? effort : undefined;
}

// Because Claude Code retries every 401 and the account pool blocks on 401, a missing agy sign-in is a final 403.
function agyFailure(error: unknown): AntigravityError {
  if (error instanceof AntigravityError) return error;
  if (error instanceof AgyError && error.code === AGY_AUTH_REQUIRED_CODE) {
    return new AntigravityError(error.message, 403, 'UNAUTHENTICATED', undefined, AGY_SIGN_IN_MESSAGE);
  }
  return new AntigravityError(error instanceof Error ? error.message : 'agy failed.');
}

async function streamTurn(options: LanguageModelV4CallOptions, modelId: string, threads: AgyThreads,
): Promise<ReadableStream<LanguageModelV4StreamPart>> {
  const instructions = leadingInstructions(options.prompt);
  const cwd = WORKING_DIRECTORY.exec(instructions)?.[1] ?? process.cwd();
  const cancelled = new AbortController();
  const signal = options.abortSignal ? AbortSignal.any([options.abortSignal, cancelled.signal]) : cancelled.signal;
  return new ReadableStream<LanguageModelV4StreamPart>({
    async start(controller) {
      controller.enqueue({ type: 'stream-start', warnings: [] });
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      const turn = new AgyTurnStream(part => { if (!signal.aborted) controller.enqueue(part); });
      const key = threadKey(options, instructions);
      try {
        turn.finish(await threads.run(key ?? randomUUID(), {
          cwd, instructions: compatibleAntigravityInstructionText(instructions), modelId, effort: requestedEffort(options), keepWarm: keepsAgyWarm(options), once: !key, signal,
          plan: known => nextAgyTurn(options.prompt, known), onUpdate: params => turn.accept(params),
        }));
        if (!signal.aborted) controller.close();
      } catch (error) {
        controller.error(signal.aborted ? signal.reason : agyFailure(error));
      }
    },
    cancel() { cancelled.abort(); },
  });
}

async function collect(stream: ReadableStream<LanguageModelV4StreamPart>): Promise<LanguageModelV4GenerateResult> {
  const content: LanguageModelV4Content[] = [];
  for await (const part of stream) {
    if (part.type === 'text-start') content.push({ type: 'text', text: '' });
    if (part.type === 'reasoning-start') content.push({ type: 'reasoning', text: '' });
    const last = content.at(-1);
    if ((part.type === 'text-delta' || part.type === 'reasoning-delta') && (last?.type === 'text' || last?.type === 'reasoning')) last.text += part.delta;
    if (part.type === 'finish') return { content, finishReason: part.finishReason, usage: part.usage, warnings: [] };
  }
  throw new AntigravityError('agy ended the turn without a result.');
}

export function createAgyLanguageModel(modelId: string, threads: AgyThreads = sharedThreads): LanguageModelV4 {
  return {
    specificationVersion: 'v4', provider: AGY_PROVIDER_ID, modelId, supportedUrls: {},
    async doGenerate(options) { return collect(await streamTurn(options, modelId, threads)); },
    async doStream(options) { return { stream: await streamTurn(options, modelId, threads) }; },
  };
}
