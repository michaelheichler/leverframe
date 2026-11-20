# Testing

## Test Strategy

Compaction changes require focused Vitest coverage before production edits. Use pure request and metadata seams first. Add a captured Claude Code stream fixture before changing stream behavior.

## Safety Net Map

| Module | Pinned behaviors | Test files | Gaps |
|---|---|---|---|
| `src/sdk-adapter.ts` | Only the exact Claude Code compaction request disables tools. Ordinary structured output keeps its tool choice. | `tests/sdk-adapter.test.ts` | No captured failing API stream. |
| `src/sdk-adapter.ts` | A text response ends with valid Anthropic SSE terminal events. | `tests/sdk-adapter.test.ts` | No end-to-end compact-request stream fixture. |
| `src/registry/chatgpt-plan-models.ts` | The account catalog supplies context metadata. Missing or invalid limits stay unconfirmed. | `tests/openai-oauth-refresh.test.ts` | The model picker needs confirmed limits. |
| `src/context/` | Tool groups, budgets, watcher state, and request rewrite preserve their current contracts. | `tests/context-control.test.ts`, `tests/request-compaction.test.ts` | No production caller connects the modules. |
| `src/oauth/chatgpt-codex-login.ts`, `src/oauth/chatgpt-codex-credential.ts` | The Codex device code sign-in, refresh with the Codex client ID, and the ChatGPT account read only from the `chatgpt_account_id` claims (an `organizations` list gives no account). Retired Sign in with ChatGPT credentials and credentials with a non-finite expiry neither resolve nor refresh. | `tests/openai-chatgpt-plan-oauth.test.ts`, `tests/openai-chatgpt-plan-credentials.test.ts` | None known. |
| `src/openai-chatgpt-plan-headers.ts`, `src/openai-chatgpt-plan-transport.ts` | Requests go to the Codex backend with `session-id` equal to `prompt_cache_key`, a per-conversation `thread-id` and `x-client-request-id`, the account, originator, user agent and version headers. Forged SDK affinity headers are dropped, encrypted reasoning is always included, the turn state lives for one turn per thread, and a transient 401 is replayed with the same bytes. | `tests/openai-chatgpt-plan-codex-headers.test.ts`, `tests/openai-chatgpt-plan-transport.test.ts`, `tests/account-pool-transient-auth-retry.test.ts`, `tests/codex-session-affinity-proxy-route.test.ts`, `tests/openai-chat-session-affinity-route.test.ts` (the Chat Completions route sends `thread-id` with a matching `x-client-request-id`) | The backend reaction to the turn state is not observed offline. |
| `src/openai-chatgpt-plan-client.ts` | The client version rises to a higher catalog minimum given as a string or an array. Responses Lite models get one leading `additional_tools` item whose bytes stay the same across turns of a thread. | `tests/openai-chatgpt-plan-codex-headers.test.ts`, `tests/openai-chatgpt-plan-threads.test.ts`, `tests/codex-session-affinity-proxy-route.test.ts` | Image detail clearing for Lite models is not ported. |
| `src/openai-chatgpt-plan-append-only-tools.ts`, `src/openai-chatgpt-plan-cache-diagnostics.ts` | Append-only tool history and the diagnostics baseline key on the conversation thread, so interleaved subagents of one session do not reset each other. Append-only tools are on by default and only `LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS=0` turns them off (an exact match, so `false` or an empty value keeps them on). With the default, a tool added mid-session goes into an `additional_tools` item at the end of the input while the top-level tools keep the first list, and on a Responses Lite model the leading `at_` item keeps its bytes across turns while the later declaration replays at its original position. | `tests/openai-chatgpt-plan-threads.test.ts`, `tests/openai-chatgpt-plan-append-only-tools.test.ts`, `tests/openai-chatgpt-plan-prefix-diagnostics.test.ts` | None known. |
| `src/sdk-request-translation.ts`, `src/openai-request-translation.ts` | The thread key stays the same across turns and tool discovery and changes with the system prompt, the declared tools, the first user message or the session. After compaction or a mid-session system prompt change the thread key changes and the session cache key stays. Two subagents with the same system prompt, tools and first message share one thread key by design. Chat Completions requests with a session get the same kind of thread key, stable across turns and absent without a session. | `tests/chatgpt-plan-session-affinity.test.ts`, `tests/openai-chat-session-affinity.test.ts` | None known. |
| `src/registry/chatgpt-plan-account.ts` | A repeat sign-in replaces the matching account, a retired slot is reused for a new account before the pool grows, the matching valid account wins over a retired slot, a named sign-in always adds an account, and a different account is added beside the others. | `tests/chatgpt-plan-sign-in-save.test.ts` | Only the first retired account is overwritten. |
| `src/registry/refresh-models.ts` | Discovery reads `/codex/models?client_version=0.170.0` with the account header (from the token claims, else the stored account), `originator` and the Codex-shaped `User-Agent`, and keeps `use_responses_lite` and `minimal_client_version`. | `tests/openai-oauth-refresh.test.ts` | None known. |
| `node:sqlite` (built-in retrieval floor) | The Node built-in `DatabaseSync(':memory:')`, with no flags or extensions, creates an FTS5 table, matches a bound term, and ranks by `bm25()` so the denser match comes first and a row without the term never appears. | `tests/retrieval-sqlite-floor.test.ts` | Runs on the Node that runs Vitest. It does not cover the retriever code that will use SQLite. |
| `src/retrieval/workspace-index.ts` (Phase 1 of the built-in retrieval plan) | A trusted index finds an eligible definition after the first 256 paths. It answers cold with no hits and writes nothing before `start()`. Behaviour words match camel and snake case identifiers, and definitions and path matches rank above body mentions. A query is an OR of its terms after common English stopwords are dropped, so a full sentence question finds the definition and a query of stopwords alone matches nothing. FTS and regex syntax in a query is literal. A second launch reuses only records whose current bytes hash the same, so a same-size edit with a restored mtime is reindexed. Changed, deleted, symlink-swapped, revoked or denied files never return a hit, and the new bytes are indexed after a refresh. Untracked files enter only after an observed successful read or write, ignored, generated, vendor, hidden and credential files never enter, and without Git only observed files are indexed. A corrupt snapshot, a different key or a keyring outage leaves a working RAM index, and the outage persists nothing. Coverage reports `persisted`, which is false when the save fails over the total disk quota. Records beyond the snapshot quota are skipped and counted, the records held under it still persist, and a second launch reuses every held record and skips the same excess. Two concurrent launches leave one reusable snapshot, an idle worker is evicted and restored from its snapshot, and the 64 KiB file cap holds. Handles on one real root, symlink aliases included, share one worker, and closing one handle (even twice) keeps the others serving. Past the process worker limit an index reports `limited`, answers cold without scanning, and serves once a slot frees. Without `node:sqlite` it reports `unavailable` and never restarts the scan. A warm search starts no git process (PATH shim). No plaintext, SQLite database or sidecar appears outside the workspace or inside it. | `tests/workspace-index.test.ts` | The worker limit test assumes 4 workers. The FTS page budget path to `unavailable` and the 32 MiB default record limit have no test, because filling them takes tens of MiB. The five-minute default lifetime and the queued refresh bound have no test. |
| `src/retrieval/index-store.ts` (Phase 1 of the built-in retrieval plan) | The encrypted snapshot returns the saved per-file records after a reopen, lives in a private keyed directory under `getAppHome()/retrieval/` that does not name the workspace, and is replaced in place. It holds no plaintext path, term or hash. A flipped or truncated byte, another key, a copy from another workspace or a planted symlink discards it, and a discarded snapshot is removed. A keyring outage yields no store and no files. A snapshot expires at 30 days, a save above the quota fails and keeps the previous snapshot, and two concurrent saves leave one complete snapshot. Unexpired snapshots of other workspaces count toward the total disk quota, and one older than 30 days does not count and is deleted when a save meets it. | `tests/retrieval-index-store.test.ts` | Format version binding has no black-box test. The total quota tests plant a sparse 4 GiB foreign snapshot and date it by mtime. |

## Characterization Backlog

- [ ] Capture and replay the Claude Code request and SSE response from a pre-compaction stream break. (Codex, P0)
- [ ] Add an adapter-level compact-request stream fixture that asserts terminal SSE events. (Codex, P0)
- [ ] Add a live-model metadata fixture that proves `context_window` provenance from the ChatGPT OAuth endpoint. (Codex, P0)

## CI Gates

Run `corepack pnpm exec vitest run tests/context-control.test.ts tests/request-compaction.test.ts tests/openai-oauth-refresh.test.ts tests/sdk-adapter.test.ts` before a Compaction change.

## Compact Stream Checks

Run `corepack pnpm exec vitest run tests/proxy.test.ts tests/live-claude-haiku.test.ts` to verify the local compact-request stream. It uses only a loopback OpenAI-compatible SSE fixture.

The Claude Code smoke test skips by default. Set `LEVERFRAME_LIVE_CLAUDE_COMPACTION_TEST=1` and set `LEVERFRAME_LIVE_CLAUDE_MODEL` to an identifier matching `^claude-haiku-[a-z0-9.-]+$` to opt in. The test rejects every other model before it invokes Claude Code and forwards that exact identifier with `--model`.

The Haiku smoke test does not validate the ChatGPT OAuth translation route. The local proxy fixture covers that translation boundary without an external provider call.

## Live provider Claude Code smoke

`tests/live-provider-claude-smoke.test.ts` sends a one-shot Claude Code prompt through `leverframe claude --proxy` for each registered provider that already has credentials. It picks the cheapest catalog model (preferred ids include Luna, hy3, Copilot flash, Haiku). Anthropic uses Claude Code's native model id. Other providers use `--model leverframe:<provider-id>:<model-id>`.

The command is always:

```bash
leverframe claude --proxy -- \
  --bare --tools "" \
  --print "Reply with exactly one word: OK" \
  --model <model-ref>
```

`--bare` stays even if OAuth looks broken. An OAuth failure on a `leverframe:` model is a Leverframe routing fault, not a reason to drop `--bare`.

**Skip vs pass vs fail**

- Skip the live suite when `LEVERFRAME_SKIP_LIVE_PROVIDER_SMOKE=1`.
- Skip when Claude CLI is missing, or no enabled provider has credentials (CI usually skips).
- Auto-run after a local install when Claude CLI and at least one configured provider exist.
- Force a hard fail on missing prerequisites with `LEVERFRAME_LIVE_PROVIDER_SMOKE=1`.
- Pass. The model replies `OK`, or the output is a quota/limit/429 (routing worked).
- Fail. Leverframe proxy/routing/OAuth errors, crashes, or timeouts. Failures include provider id, model id, exit code, kind, and a redacted snippet. Logs and test files omit secrets.

A temp `LEVERFRAME_HOME` holds only the smoke favorites so proxy mode can route cheapest models without mutating `~/.leverframe` or deleting `smoke-*` aliases.

The wrapper `scripts/smoke-subscription-models.sh` runs this Vitest file. The test file is the source of truth.

```bash
corepack pnpm exec vitest run tests/live-provider-claude-smoke.test.ts
```

# Antigravity deterministic verification

```bash
pnpm exec vitest run tests/antigravity-*.test.ts
pnpm typecheck
pnpm lint
pnpm build
node scripts/verify-package-contents.mjs
```

These fixtures mock external Google transport and use local HTTP listeners.
Never run headless Claude for verification, including live smoke scripts
mentioned elsewhere here. Run real conversations interactively.
See [Antigravity verification](ANTIGRAVITY-VERIFICATION.md).

