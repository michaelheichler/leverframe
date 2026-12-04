import { objectRecord } from '../antigravity/types.js';

interface PendingWait {
  restart: () => void;
  stop: (reason: Error) => void;
}

/** Because agy reports the context window only when it changes, after the reply that caused it. */
export class AgyContextSize {
  private latest: number | undefined;
  private pending: PendingWait | undefined;
  private cancelled: Error | undefined;

  constructor(private readonly quietMs: number) {}

  accept(method: string, params: unknown): void {
    if (method !== 'session/update' || this.cancelled) return;
    const update = objectRecord(objectRecord(params)?.update);
    const size = update?.size;
    if (update?.sessionUpdate !== 'usage_update' || typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) return;
    this.latest = size;
    this.pending?.restart();
  }

  settle(): Promise<number | undefined> {
    if (this.cancelled) return Promise.reject(this.cancelled);
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (): void => {
        clearTimeout(timer);
        this.pending = undefined;
      };
      const restart = (): void => {
        clearTimeout(timer);
        timer = setTimeout(() => { finish(); resolve(this.latest); }, this.quietMs);
      };
      this.pending = { restart, stop: reason => { finish(); reject(reason); } };
      restart();
    });
  }

  cancel(reason: Error): void {
    this.cancelled = reason;
    this.pending?.stop(reason);
  }
}
