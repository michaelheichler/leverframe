export const AGY_PROVIDER_ID = 'antigravity-cli';
export const AGY_SESSION_HEADER = 'x-leverframe-agy-session';
export const AGY_AGENT_TYPE_HEADER = 'x-leverframe-agy-agent-type';
// Because the agy ACP docs define JSON-RPC code -32000 as "Authentication required" (antigravity.google/docs/ide/extensions/acp).
export const AGY_AUTH_REQUIRED_CODE = -32000;
export const AGY_SIGN_IN_MESSAGE = 'The Antigravity CLI is not signed in on this host. Sign in to it there, then retry.';

export class AgyError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = 'AgyError';
  }
}

export interface AgyRpc {
  call(method: string, params: unknown, signal?: AbortSignal): Promise<unknown>;
  notify(method: string, params: unknown): void;
  close(error?: Error): void;
}
