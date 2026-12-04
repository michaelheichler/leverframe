import type { LanguageModelV4StreamPart, LanguageModelV4Usage } from '@ai-sdk/provider';
import { AntigravityError, objectRecord } from '../antigravity/types.js';

type Emit = (part: LanguageModelV4StreamPart) => void;
const AGY_WARNING_MARK = '⚠';
const QUOTA_NOTICE = /\b(?:quota|limits?)\b/i;
const RESET_IN = /Resets in (?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i;

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function agyUsage(result: unknown): LanguageModelV4Usage {
  const usage = objectRecord(objectRecord(result)?.usage);
  const cacheRead = tokenCount(usage?.cachedReadTokens);
  const reasoning = tokenCount(usage?.thoughtTokens);
  return {
    inputTokens: {
      total: tokenCount(usage?.inputTokens), noCache: undefined, cacheRead, cacheWrite: tokenCount(usage?.cachedWriteTokens),
    },
    outputTokens: { total: tokenCount(usage?.outputTokens), text: undefined, reasoning },
  };
}

/** Because agy states the reset only as text, such as "Resets in 109h26m30s". */
export function agyResetDelayMs(notice: string): number | undefined {
  const match = RESET_IN.exec(notice);
  if (!match?.slice(1).some(Boolean)) return undefined;
  const [days, hours, minutes, seconds] = match.slice(1).map(value => Number(value ?? 0));
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

// Because an empty usage object proves no model work, only token counts do.
function reportsTokens(result: unknown): boolean {
  const { inputTokens, outputTokens } = agyUsage(result);
  return inputTokens.total !== undefined || outputTokens.total !== undefined;
}

function agyNoticeError(notice: string): AntigravityError {
  return QUOTA_NOTICE.test(notice)
    ? new AntigravityError(notice, 429, 'RESOURCE_EXHAUSTED', agyResetDelayMs(notice))
    : new AntigravityError(notice, 502, 'UNAVAILABLE');
}

export function agyAnswerChunk(params: unknown): string {
  const update = objectRecord(objectRecord(params)?.update);
  const text = objectRecord(update?.content)?.text;
  return update?.sessionUpdate === 'agent_message_chunk' && typeof text === 'string' ? text : '';
}

/** Because agy reports a used-up quota as answer text without token usage. */
export class AgyTurnStream {
  private open: { type: 'text' | 'reasoning'; id: string } | undefined;
  private held = '';
  private notice: string | undefined;
  private blocks = 0;

  constructor(private readonly emit: Emit) {}

  accept(params: unknown): void {
    const update = objectRecord(objectRecord(params)?.update);
    const content = objectRecord(update?.content);
    if (update?.sessionUpdate === 'agent_message_chunk' && typeof content?.text === 'string') this.answer(content.text);
    if (update?.sessionUpdate === 'agent_thought_chunk' && typeof content?.text === 'string') this.think(content.text);
    if (update?.sessionUpdate === 'tool_call' && typeof update.title === 'string') this.think(`\n[agy] ${update.title}\n`);
  }

  finish(result: unknown): void {
    const notice = this.holdsNotice() ? this.held.trim() : this.notice;
    if (notice && !reportsTokens(result)) throw agyNoticeError(notice);
    this.release();
    this.closeBlock();
    const stopReason = objectRecord(result)?.stopReason;
    this.emit({
      type: 'finish', usage: agyUsage(result),
      finishReason: {
        unified: stopReason === 'max_tokens' ? 'length' : stopReason === 'refusal' ? 'content-filter' : 'stop',
        raw: typeof stopReason === 'string' ? stopReason : undefined,
      },
    });
  }

  private holdsNotice(): boolean {
    return this.held.trimStart().startsWith(AGY_WARNING_MARK);
  }

  private answer(text: string): void {
    if (this.open?.type === 'text') return this.write('text', text);
    this.held += text;
    if (this.held.trim() && !this.holdsNotice()) this.release();
  }

  // Because subagent results must stay clean, a notice before more work is reasoning.
  private think(text: string): void {
    if (this.holdsNotice()) {
      this.notice = this.held.trim();
      this.held = '';
      this.write('reasoning', `\n[agy] ${this.notice}\n`);
    } else {
      this.release();
    }
    this.write('reasoning', text);
  }

  private release(): void {
    const held = this.held;
    this.held = '';
    if (held.trim()) this.write('text', held);
  }

  private write(type: 'text' | 'reasoning', delta: string): void {
    if (this.open?.type !== type) {
      this.closeBlock();
      this.open = { type, id: `agy-${this.blocks++}` };
      this.emit({ type: `${type}-start`, id: this.open.id });
    }
    this.emit({ type: `${type}-delta`, id: this.open.id, delta });
  }

  private closeBlock(): void {
    if (this.open) this.emit({ type: `${this.open.type}-end`, id: this.open.id });
    this.open = undefined;
  }
}
