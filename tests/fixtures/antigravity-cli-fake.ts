import type { StartAgy } from '../../src/antigravity-cli/threads.js';
import { AgyError } from '../../src/antigravity-cli/types.js';

type AgyEvent =
  | { event: 'start'; cwd: string }
  | { event: 'stop' }
  | { event: 'call' | 'notify'; method: string; params: unknown };

export type AgyAnswer = (sendText: (text: string) => void) => unknown;
export type AgyCallScript = Record<string, Array<'answer' | 'silent' | 'fail' | AgyError>>;
export type AgySessionReplies = Partial<Record<'session/new' | 'session/resume', object>>;

export function textUpdate(sessionUpdate: string, text: string) {
  return { sessionId: 'session', update: { sessionUpdate, content: { type: 'text', text } } };
}

export function fakeAgyProcess(answer: AgyAnswer = () => ({ stopReason: 'end_turn' }), script: AgyCallScript = {}, sessionReplies: AgySessionReplies = {}) {
  const events: AgyEvent[] = [];
  let sessions = 0;
  const start: StartAgy = ({ cwd, onNotification }) => {
    events.push({ event: 'start', cwd });
    const sendText = (text: string) => onNotification('session/update', textUpdate('agent_message_chunk', text));
    const replies = new Map<string, () => unknown>([
      ['session/new', () => ({ ...sessionReplies['session/new'], sessionId: `session-${++sessions}` })],
      ['session/resume', () => sessionReplies['session/resume'] ?? {}],
      ['session/prompt', () => answer(sendText)],
      ['silent', () => new Promise(() => {})],
      ['fail', () => { throw new AgyError('agy refused the call'); }],
    ]);
    const stopped = new AbortController();
    const closed = new Promise<never>((_, reject) => {
      stopped.signal.addEventListener('abort', () => { events.push({ event: 'stop' }); reject(new AgyError('agy stopped')); });
    });
    closed.catch(() => {});
    const reply = async (method: string) => {
      const step = script[method]?.shift() ?? 'answer';
      return step instanceof AgyError ? Promise.reject(step) : replies.get(step === 'answer' ? method : step)?.() ?? {};
    };
    return {
      rpc: {
        call: (method, params) => {
          events.push({ event: 'call', method, params });
          return Promise.race([closed, reply(method)]);
        },
        notify: (method, params) => { events.push({ event: 'notify', method, params }); },
        close: () => {},
      },
      stop: () => stopped.abort(),
    };
  };
  const paramsOf = (method: string) => events.flatMap(item => 'method' in item && item.method === method ? [item.params] : []);
  const lifecycle = () => events.flatMap(item => 'method' in item ? [] : [item.event]);
  const calls = () => events.flatMap(item => item.event === 'call' ? [{ method: item.method, params: item.params }] : []);
  return { start, events, paramsOf, lifecycle, calls };
}
