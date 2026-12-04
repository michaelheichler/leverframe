import { createHash } from 'node:crypto';
import type {
  LanguageModelV4FilePart, LanguageModelV4Message, LanguageModelV4Prompt, LanguageModelV4ToolResultOutput,
} from '@ai-sdk/provider';

export type AgyContentBlock = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };

export interface AgyTurnInput {
  blocks: AgyContentBlock[];
  historyHashes: string[];
  startsNewSession: boolean;
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function imageBlock(part: LanguageModelV4FilePart): AgyContentBlock | undefined {
  if (!part.mediaType.startsWith('image/') || part.data.type !== 'data') return undefined;
  const { data } = part.data;
  return { type: 'image', mimeType: part.mediaType, data: typeof data === 'string' ? data : Buffer.from(data).toString('base64') };
}

function userBlocks(message: LanguageModelV4Message): AgyContentBlock[] {
  if (message.role === 'system') return [{ type: 'text', text: `<system-reminder>\n${message.content}\n</system-reminder>` }];
  if (message.role !== 'user') return [];
  return message.content.flatMap(part => {
    const block = part.type === 'text' ? { type: 'text' as const, text: part.text } : imageBlock(part);
    return block ? [block] : [];
  });
}

type TranscriptPiece = string | AgyContentBlock;

function filePiece(mediaType: string, data: LanguageModelV4FilePart['data']): TranscriptPiece {
  const image = mediaType.startsWith('image/') && data.type === 'data' ? imageBlock({ type: 'file', mediaType, data }) : undefined;
  return image ?? `[file ${mediaType}]`;
}

function toolOutputPieces(output: LanguageModelV4ToolResultOutput): TranscriptPiece[] {
  if (output.type === 'text' || output.type === 'error-text') return [output.value];
  if (output.type === 'json' || output.type === 'error-json') return [JSON.stringify(output.value)];
  if (output.type === 'execution-denied') return ['[tool call denied]'];
  return output.value.map(part => part.type === 'text' ? part.text : part.type === 'file' ? filePiece(part.mediaType, part.data) : `[${part.type}]`);
}

function transcriptPieces(message: LanguageModelV4Message): TranscriptPiece[] {
  if (message.role === 'system') return [message.content];
  return message.content.flatMap((part): TranscriptPiece[] => {
    if (part.type === 'text') return [part.text];
    if (part.type === 'file' && message.role === 'user') return [filePiece(part.mediaType, part.data)];
    if (part.type === 'tool-call') return [`[tool call ${part.toolName}] ${JSON.stringify(part.input)}`];
    if (part.type === 'tool-result') return toolOutputPieces(part.output);
    return [];
  });
}

const TRANSCRIPT_LABELS = { system: 'System reminder', user: 'User', assistant: 'Assistant', tool: 'Tool result' } as const;

function appendPiece(blocks: AgyContentBlock[], piece: TranscriptPiece): void {
  const last = blocks.at(-1);
  if (typeof piece !== 'string') blocks.push(piece);
  else if (last?.type === 'text') last.text += piece;
  else blocks.push({ type: 'text', text: piece });
}

/** Because a new agy session sees earlier images only as image blocks. */
function transcriptBlocks(messages: LanguageModelV4Prompt): AgyContentBlock[] {
  const blocks: AgyContentBlock[] = [];
  for (const message of messages) {
    const pieces = transcriptPieces(message).filter(piece => piece !== '');
    if (!pieces.length) continue;
    appendPiece(blocks, `${blocks.length ? '\n\n' : '<conversation-so-far>\n'}${TRANSCRIPT_LABELS[message.role]}:`);
    for (const piece of pieces) {
      appendPiece(blocks, '\n');
      appendPiece(blocks, piece);
    }
  }
  if (blocks.length) appendPiece(blocks, '\n</conversation-so-far>');
  return blocks;
}

function conversationOf(prompt: LanguageModelV4Prompt): LanguageModelV4Prompt {
  const start = prompt.findIndex(message => message.role !== 'system');
  return start < 0 ? [] : prompt.slice(start);
}

export function leadingInstructions(prompt: LanguageModelV4Prompt): string {
  const start = prompt.findIndex(message => message.role !== 'system');
  return prompt.slice(0, start < 0 ? prompt.length : start).map(message => message.role === 'system' ? message.content : '').join('\n\n');
}

export function agyAnswerHash(text: string): string | undefined {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized ? digest(['assistant', normalized]) : undefined;
}

function historyHash(message: LanguageModelV4Message): string | undefined {
  if (message.role === 'user' || message.role === 'system') return digest(userBlocks(message));
  if (message.role === 'tool') return digest(['tool', message.content]);
  const text = message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('');
  const calls = message.content.flatMap(part => part.type === 'tool-call' ? [[part.toolName, part.input]] : []);
  return calls.length ? digest(['assistant', text, calls]) : agyAnswerHash(text);
}

/** Because agy keeps its own history, so only new user input may travel. */
export function nextAgyTurn(prompt: LanguageModelV4Prompt, known: readonly string[]): AgyTurnInput {
  const conversation = conversationOf(prompt);
  const tracked = conversation.flatMap(message => {
    const hash = historyHash(message);
    return hash ? [{ message, hash }] : [];
  });
  const historyHashes = tracked.map(entry => entry.hash);
  const fresh = tracked.slice(known.length);
  const extendsKnown = known.length > 0 && fresh.length > 0 && known.every((hash, index) => hash === historyHashes[index])
    && fresh.every(({ message }) => message.role === 'user' || message.role === 'system');
  if (extendsKnown) return { blocks: fresh.flatMap(({ message }) => userBlocks(message)), historyHashes, startsNewSession: false };
  const lastAnswer = conversation.reduce((last, message, index) => message.role === 'assistant' || message.role === 'tool' ? index : last, -1);
  return {
    blocks: [...transcriptBlocks(conversation.slice(0, lastAnswer + 1)), ...conversation.slice(lastAnswer + 1).flatMap(userBlocks)],
    historyHashes, startsNewSession: true,
  };
}
