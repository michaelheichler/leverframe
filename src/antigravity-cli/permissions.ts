import { objectRecord } from '../antigravity/types.js';

type AgyPermissionAnswer = { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } };

export function answerAgyPermission(params: unknown): AgyPermissionAnswer {
  const options = objectRecord(params)?.options;
  const allowOnce = Array.isArray(options)
    ? options.map(objectRecord).find(option => option?.kind === 'allow_once') : undefined;
  return typeof allowOnce?.optionId === 'string'
    ? { outcome: { outcome: 'selected', optionId: allowOnce.optionId } }
    : { outcome: { outcome: 'cancelled' } };
}
