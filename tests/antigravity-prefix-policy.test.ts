import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { applyRequestContextPolicy } from '../src/context/request-policy.js';
import { createEvidenceStore } from '../src/context/evidence-store.js';
import { translateRequest } from '../src/sdk-request-translation.js';

const { openEvidenceStore } = vi.hoisted(() => ({ openEvidenceStore: vi.fn() }));
vi.mock('../src/context/evidence-runtime.js', () => ({ openEvidenceStore }));

let fixtureHome: string;
beforeEach(() => {
  fixtureHome = mkdtempSync(join(process.env['HOME']!, 'antigravity-evidence-'));
  openEvidenceStore.mockImplementation(async () => createEvidenceStore({
    directory: join(fixtureHome, 'evidence'), key: Buffer.alloc(32, 7), workspaceId: 'fixture-workspace',
  }));
});
afterEach(() => {
  vi.resetAllMocks();
  rmSync(fixtureHome, { recursive: true, force: true });
});

function repeatedToolHistory(content = 'Fixture source content.\n'.repeat(1000)) {
  return [
    { role: 'user', content: 'Inspect the fixture source.' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tool-1', name: 'read', input: { path: 'fixture.ts' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-1', content }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tool-2', name: 'read', input: { path: 'fixture.ts' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-2', content }] },
    { role: 'assistant', content: 'The fixture source matches.' },
    { role: 'user', content: 'Continue the analysis.' },
  ];
}

type FixtureRequest = { model: string; messages: ReturnType<typeof repeatedToolHistory> };

function toolResultContent(request: FixtureRequest, index: number) {
  const blocks = request.messages[index]!.content as Array<{ content: string }>;
  return blocks[0]!.content;
}

function runPolicy(request: FixtureRequest, sessionId = 'fixture-session', accountScope = 'fixture-account') {
  return applyRequestContextPolicy({
    request, sessionId, accountScope, routeIdentity: 'antigravity:gemini-fixture-model:fixture-account',
    contextWindow: 1_000_000, signal: new AbortController().signal,
  });
}

// Principle: Prefer output based tests.
it('reduces duplicate Antigravity tool content while retaining the first exact result', async () => {
  const request = { model: 'gemini-fixture-model', messages: repeatedToolHistory() };

  const result = await runPolicy(request);

  expect(result).toMatchObject({ outcome: 'reduced', reason: 'duplicate_evidence' });
  expect(Buffer.byteLength(JSON.stringify(result.request))).toBeLessThan(Buffer.byteLength(JSON.stringify(request)));
  expect(toolResultContent(result.request, 2)).toBe(toolResultContent(request, 2));
  expect(toolResultContent(result.request, 4)).toMatch(/lfe1_[a-f0-9]{48}/);
  expect(openEvidenceStore.mock.calls).toEqual([[]]);
});

// Principle: Use real instances of managed dependencies.
it('reuses the same evidence reference and transformed prefix after reopening the local store', async () => {
  const request = { model: 'gemini-fixture-model', messages: repeatedToolHistory() };
  const appended = {
    ...request, messages: [...request.messages, { role: 'assistant', content: 'Further analysis.' }, { role: 'user', content: 'Inspect the next section.' }],
  };

  const first = await runPolicy(request);
  const next = await runPolicy(appended);

  expect(next.request.messages.slice(0, first.request.messages.length)).toEqual(first.request.messages);
  expect(toolResultContent(next.request, 4)).toBe(toolResultContent(first.request, 4));
  expect(Buffer.byteLength(JSON.stringify(next.request))).toBeLessThan(Buffer.byteLength(JSON.stringify(appended)));
  expect(openEvidenceStore.mock.calls).toEqual([[], []]);
});

// Principle: Use real instances of managed dependencies.
it('keeps duplicate evidence references isolated between conversation sessions', async () => {
  const request = { model: 'gemini-fixture-model', messages: repeatedToolHistory() };

  const [first, second] = await Promise.all([runPolicy(request, 'session-one'), runPolicy(request, 'session-two')]);

  expect(toolResultContent(first.request, 4)).toMatch(/lfe1_[a-f0-9]{48}/);
  expect(toolResultContent(second.request, 4)).toMatch(/lfe1_[a-f0-9]{48}/);
  expect(toolResultContent(first.request, 4).match(/lfe1_[a-f0-9]{48}/)?.[0])
    .not.toBe(toolResultContent(second.request, 4).match(/lfe1_[a-f0-9]{48}/)?.[0]);
  expect(openEvidenceStore.mock.calls).toEqual([[], []]);
});

// Principle: Use real instances of managed dependencies.
it('keeps duplicate evidence references isolated between subscription accounts', async () => {
  const request = { model: 'gemini-fixture-model', messages: repeatedToolHistory() };

  const [first, second] = await Promise.all([
    runPolicy(request, 'same-session', 'first-account'), runPolicy(request, 'same-session', 'second-account'),
  ]);

  expect(toolResultContent(first.request, 4)).toMatch(/lfe1_[a-f0-9]{48}/);
  expect(toolResultContent(second.request, 4)).toMatch(/lfe1_[a-f0-9]{48}/);
  expect(toolResultContent(first.request, 4).match(/lfe1_[a-f0-9]{48}/)?.[0])
    .not.toBe(toolResultContent(second.request, 4).match(/lfe1_[a-f0-9]{48}/)?.[0]);
  expect(openEvidenceStore.mock.calls).toEqual([[], []]);
});

// Principle: Prefer output based tests.
it('retains the original Antigravity request when the subscription account scope is absent', async () => {
  const request = { model: 'gemini-fixture-model', messages: repeatedToolHistory() };

  const result = await applyRequestContextPolicy({
    request, sessionId: 'fixture-session', routeIdentity: 'antigravity:gemini-fixture-model:fixture-account',
    contextWindow: 1_000_000, signal: new AbortController().signal,
  });

  expect(result.request).toBe(request);
  expect(result).toMatchObject({ outcome: 'unchanged', reason: 'missing_account_scope' });
  expect(openEvidenceStore.mock.calls).toEqual([]);
});

// Principle: Use real instances of managed dependencies.
it('stores changed duplicate content under a different evidence reference', async () => {
  const firstRequest = { model: 'gemini-fixture-model', messages: repeatedToolHistory() };
  const changedRequest = { model: 'gemini-fixture-model', messages: repeatedToolHistory('Changed fixture source.\n'.repeat(1000)) };

  const [first, changed] = await Promise.all([runPolicy(firstRequest), runPolicy(changedRequest)]);

  expect(toolResultContent(first.request, 4)).toMatch(/lfe1_[a-f0-9]{48}/);
  expect(toolResultContent(changed.request, 4)).toMatch(/lfe1_[a-f0-9]{48}/);
  expect(toolResultContent(changed.request, 4)).not.toBe(toolResultContent(first.request, 4));
  expect(toolResultContent(changed.request, 2)).toBe(toolResultContent(changedRequest, 2));
  expect(openEvidenceStore.mock.calls).toEqual([[], []]);
});

// Principle: Mock only at the edge.
it('retains the original Antigravity request when local evidence storage is unavailable', async () => {
  const request = { model: 'gemini-fixture-model', messages: repeatedToolHistory() };
  openEvidenceStore.mockRejectedValue(new Error('Fixture storage unavailable'));

  const result = await runPolicy(request);

  expect(result.request).toBe(request);
  expect(result).toMatchObject({ outcome: 'unchanged', reason: 'evidence_unavailable' });
  expect(openEvidenceStore.mock.calls).toEqual([[]]);
});

// Principle: Prefer output based tests.
it.each(['24e85', 'cb57d'])('removes volatile billing attribution %s from the Antigravity system prefix', attribution => {
  const request = {
    model: 'gemini-fixture-model', max_tokens: 100,
    system: [
      { text: `x-anthropic-billing-header: cc_version=2.1.207.9bb; cc_entrypoint=cli; cch=${attribution};` },
      { text: 'Keep these stable fixture instructions.' },
    ],
    messages: [{ role: 'user' as const, content: 'Fixture question.' }],
  };

  const translated = translateRequest(request, '@ai-sdk/google', { reasoningMetadata: { providerId: 'antigravity' } });

  expect(translated.instructions).toBe(request.system[1]?.text);
});
