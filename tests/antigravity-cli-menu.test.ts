import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AGY_PROVIDER_ID } from '../src/antigravity-cli/types.js';
import { getProvidersPath } from '../src/paths.js';
import { runProvidersAdd } from '../src/providers-command.js';
import { emptyRegistry, saveRegistry } from '../src/registry/io.js';
import type { RegistryProvider } from '../src/registry/types.js';

const select = vi.hoisted(() => vi.fn());
vi.mock('@clack/prompts', async importOriginal => ({ ...await importOriginal<typeof import('@clack/prompts')>(), select }));

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'leverframe-agy-menu-'));
  vi.stubEnv('LEVERFRAME_HOME', home);
  expect(dirname(getProvidersPath())).toBe(home);
  select.mockReset().mockResolvedValue('noop');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

const agyProvider: RegistryProvider = {
  id: AGY_PROVIDER_ID, templateId: AGY_PROVIDER_ID, name: 'Antigravity CLI', enabled: true,
  authRef: 'none:anonymous', authType: 'none', api: { npm: '@ai-sdk/google' }, addedAt: '2026-12-01T00:00:00.000Z',
};
const otherProvider: RegistryProvider = { ...agyProvider, id: 'kimi', templateId: 'kimi', name: 'Kimi' };

const offered = () => select.mock.calls[0]?.[0].options.map((option: { value: string }) => option.value);

// Principle: Use real instances of managed dependencies.
it('does not offer the Antigravity CLI again once it is configured', async () => {
  saveRegistry({ ...emptyRegistry(), providers: [agyProvider] });

  await runProvidersAdd();

  expect(offered()).toContain('oauth:antigravity');
  expect(offered()).not.toContain('agy');
  expect(offered()).not.toContain(`api:${AGY_PROVIDER_ID}`);
});

// Principle: Use real instances of managed dependencies.
it('offers account management for other providers but not for the Antigravity CLI', async () => {
  saveRegistry({ ...emptyRegistry(), providers: [otherProvider, agyProvider] });

  await runProvidersAdd();

  expect(offered()).toContain('account:kimi');
  expect(offered()).not.toContain(`account:${AGY_PROVIDER_ID}`);
});
