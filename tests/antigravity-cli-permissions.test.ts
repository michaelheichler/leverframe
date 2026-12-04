import { describe, expect, it } from 'vitest';
import { answerAgyPermission } from '../src/antigravity-cli/permissions.js';

const allowAlways = { optionId: 'option-1', name: 'Always allow', kind: 'allow_always' };
const allowOnce = { optionId: 'option-2', name: 'Allow', kind: 'allow_once' };
const rejectOnce = { optionId: 'option-3', name: 'Deny', kind: 'reject_once' };

function permissionRequest(options: unknown) {
  return { sessionId: 'session-a', toolCall: { toolCallId: 'tool-a' }, options };
}

describe('agy permission requests', () => {
  // Principle: Prefer output based tests.
  it('allows the one call and skips the lasting rule listed first', () => {
    const answer = answerAgyPermission(permissionRequest([allowAlways, rejectOnce, allowOnce]));

    expect(answer).toEqual({ outcome: { outcome: 'selected', optionId: 'option-2' } });
  });

  // Principle: Use a parameterized test for several inputs.
  it.each([
    { request: 'only a lasting allow and a rejection', params: permissionRequest([allowAlways, rejectOnce]) },
    { request: 'an id that only looks like a one-time allow', params: permissionRequest([{ ...allowAlways, optionId: 'allow_once' }]) },
    { request: 'no options', params: permissionRequest([]) },
    { request: 'a missing option list', params: permissionRequest(undefined) },
    { request: 'no parameters', params: undefined },
  ])('cancels a request with $request', ({ params }) => {
    const answer = answerAgyPermission(params);

    expect(answer).toEqual({ outcome: { outcome: 'cancelled' } });
  });
});
