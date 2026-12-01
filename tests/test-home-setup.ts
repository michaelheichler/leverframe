import { afterAll, expect } from 'vitest';
import { basename } from 'node:path';
import { installTestHomeIsolation } from './fixtures/test-home-lifecycle.js';

installTestHomeIsolation({ env: process.env, registerAfterAll: cleanup => afterAll(cleanup) });
if (basename(expect.getState().testPath ?? '').startsWith('antigravity-')) {
  process.env['LEVERFRAME_ANTIGRAVITY_VERSION'] ??= '0.0.0';
}
