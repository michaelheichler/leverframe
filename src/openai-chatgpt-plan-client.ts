import { createHash } from 'node:crypto';
import { arch, release, type } from 'node:os';
import { VERSION } from './constants.js';

/** Because OpenAI admits GPT-6.2 only for Codex CLI 0.166.0 or later. */
export const CODEX_CLIENT_VERSION = '0.170.0';
const UUID_NAMESPACE_OID = '6ba7b812-9dad-11d1-80b4-00c04fd430c8';
const VERSION_PATTERN = /^\d+(?:\.\d+){0,2}$/;

export type ChatGptPlanModelProfile = { clientVersion: string; responsesLite: boolean };

export function parseClientVersion(value: unknown): string | undefined {
  if (Array.isArray(value) && value.length === 3 && value.every(part => Number.isSafeInteger(part) && part >= 0)) {
    return value.join('.');
  }
  return typeof value === 'string' && VERSION_PATTERN.test(value.trim()) ? value.trim() : undefined;
}

export function chatGptPlanClientVersion(minimalClientVersion: unknown): string {
  const version = parseClientVersion(minimalClientVersion);
  return version && version.localeCompare(CODEX_CLIENT_VERSION, 'en', { numeric: true }) > 0 ? version : CODEX_CLIENT_VERSION;
}

export function chatGptPlanUserAgent(clientVersion: string): string {
  const candidate = `leverframe/${clientVersion} (${type()} ${release()}; ${arch()}) leverframe/${VERSION}`;
  return candidate.replace(/[^ -~]/g, '_');
}

function uuidBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replaceAll('-', ''), 'hex');
}

function uuidV5(namespace: string, name: Buffer | string): string {
  const hash = createHash('sha1').update(uuidBytes(namespace)).update(name).digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Because Responses Lite rejects a top-level tools list. */
export function moveToolsIntoInput(body: Record<string, unknown>, threadId: string): void {
  const tools = Array.isArray(body.tools) ? body.tools : [];
  delete body.tools;
  body.parallel_tool_calls = false;
  body.reasoning = { ...body.reasoning as Record<string, unknown> | undefined, context: 'all_turns' };
  if (!tools.length || !Array.isArray(body.input)) return;
  const prefixNamespace = uuidV5(UUID_NAMESPACE_OID, threadId);
  const id = `at_${uuidV5(prefixNamespace, JSON.stringify(tools))}`;
  body.input = [{ type: 'additional_tools', id, role: 'developer', tools }, ...body.input];
}
