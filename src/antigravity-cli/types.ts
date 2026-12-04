export const AGY_PROVIDER_ID = 'antigravity-cli';
export const AGY_SESSION_HEADER = 'x-leverframe-agy-session';
export const AGY_AGENT_TYPE_HEADER = 'x-leverframe-agy-agent-type';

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
