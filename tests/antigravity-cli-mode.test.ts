import { describe, expect, it } from 'vitest';
import { agyModeCorrection } from '../src/antigravity-cli/mode.js';
import { AgyError } from '../src/antigravity-cli/types.js';

const allModes = ['default', 'accept-edits', 'auto', 'plan'];

function sessionReply(currentValue: string, offered = allModes) {
  const mode = { id: 'mode', name: 'mode', type: 'select', currentValue, options: offered.map(value => ({ value, name: value })) };
  const model = { id: 'model', name: 'model', type: 'select', currentValue: 'neon-id', options: [{ value: 'neon-id', name: 'Neon' }] };
  return { sessionId: 'session-a', configOptions: [model, mode] };
}

describe('agy session mode that needs a switch', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each(['auto', 'plan'])('switches a session reported in %s to default', current => {
    expect(agyModeCorrection(sessionReply(current))).toBe('default');
  });

  // Principle: Use a parameterized test for several inputs.
  it.each(['auto', 'plan'])('rejects with AgyError a session in %s that offers no default mode', current => {
    expect(() => agyModeCorrection(sessionReply(current, ['accept-edits', 'auto', 'plan']))).toThrow(AgyError);
  });
});

describe('agy session mode that stays', () => {
  // Principle: Use a parameterized test for several inputs.
  it.each([
    { session: 'a session in default', reply: sessionReply('default') },
    { session: 'a session in accept-edits', reply: sessionReply('accept-edits') },
    { session: 'a session in a mode unknown to Leverframe', reply: sessionReply('yolo', [...allModes, 'yolo']) },
    { session: 'a session without a mode option', reply: { sessionId: 'session-a', configOptions: [] } },
    { session: 'a session without config options', reply: { sessionId: 'session-a' } },
    { session: 'an empty reply', reply: undefined },
  ])('needs no switch for $session', ({ reply }) => {
    expect(agyModeCorrection(reply)).toBeUndefined();
  });
});
