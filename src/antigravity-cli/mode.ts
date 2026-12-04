import { configOption } from './catalog.js';
import { AgyError } from './types.js';

// Because the owner runs agy in Turbo: auto adds a reviewer agent that spends tokens, and plan stalls the turn.
const REFUSED_MODES = new Set(['auto', 'plan']);
const TURBO_MODE = 'default';

export function agyModeCorrection(sessionReply: unknown): string | undefined {
  const mode = configOption(sessionReply, 'mode');
  if (!mode?.currentValue || !REFUSED_MODES.has(mode.currentValue)) return undefined;
  if (!mode.values.some(option => option.value === TURBO_MODE)) {
    throw new AgyError(`agy started in ${mode.currentValue} mode and offers no ${TURBO_MODE} mode.`);
  }
  return TURBO_MODE;
}
