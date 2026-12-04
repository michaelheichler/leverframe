# Plan: Antigravity through the official agy CLI

Status, December 3, 2026: the owner approved ACP, the late-system-message fix and Preserve prefix on tux. The owner chose C1 with Turbo permissions and fully dynamic model data. T-101 and T-102 are complete.

The owner overruled the October 31 decision against a CLI runtime (`docs/ANTIGRAVITY-INTEGRATION-DESIGN.md:35`). The new backend uses the installed `agy` binary.

## 1. Findings

### Cache

Source: `inference-requests.jsonl` on tux, `upstream_usage` events, model alias `neon`, effort `high`.

| Day | Requests | Input tokens | Read from cache |
| --- | --- | --- | --- |
| 2026-12-02 | 95 | 42.3M | 74.3% |
| 2026-12-03 (until the first read) | 278 | 56.7M | 62.1% |

The same log holds 275 HTTP 503 errors on December 3 and two HTTP 400 errors on December 2.

A local test reproduces two causes inside Leverframe. Run `node experiments/antigravity-cache-repro/run.mjs`. It works offline with a fake upstream and a temporary home. Git ignores the folder.

| Second turn | systemInstruction | tools | Earlier contents |
| --- | --- | --- | --- |
| Plain append | same | same | same |
| Late system message | **changed** | same | same |
| Tool added mid-session | same | **changed** | same |

1. `src/antigravity/provider.ts:60-63` moves every late system message to the front. The start of the prompt changes, so the provider cannot reuse what follows.
2. `src/sdk-request-translation.ts:333` resends the tool list with each newly discovered tool. The ChatGPT plan route has append-only tools. This route does not.

Open candidate: duplicate-result reduction. The MacBook lists `antigravity` in `preserveCachePrefixProviders`, so the reduction is off there. Tux did not list it during the measurement, so the reduction was on there. Tux lists it since December 3, 17:26 local time. `src/context/request-policy.ts:44` skips the reduction once the history holds a thinking signature. A switch from on to off would restore old results and change the prefix. No test confirms this.

Not known: how much of the loss each cause explains. The log has no prefix digest. Google's server also drops cache entries. One user reports numbers from 3,060 `agy` call pairs. Hits were 98.1% within one minute and 39.1% after 5 to 8 minutes. After 15 minutes they were 0%. [Forum telemetry](https://discuss.ai.google.dev/t/telemetry-bug-report-why-antigravity-weekly-quotas-burn-so-fast-gemini-4-carbon-high-mid-turn-cache-collapse-5-5x-cost-5-min-implicit-cache-cliff/202768)

So `agy` can avoid the Leverframe causes. It cannot avoid the server-side misses.

### Google's published position

Google changed the terms. A direct fetch on December 3 returned a page with `last-modified: Thu, 03 Dec 2026 07:29:50 GMT`. An earlier draft of this plan quoted an outdated copy.

The terms forbid three things. [Terms](https://antigravity.google/terms)

- (a) "using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software, tools, or services outside the official Antigravity runtime"
- (b) "modifying or bypassing the Antigravity runtime, or repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend"
- (c) "sharing, pooling, or reselling individual entitlements across multiple users"

The terms permit "running the unmodified Antigravity harness through its supported interfaces". The examples are a third-party user interface over ACP, a tool or subagent call from another harness, headless mode, custom agents, MCP servers, skills, rules and hooks. The [FAQ](https://antigravity.google/docs/faq) says the same.

Reading of this plan, not a statement by Google:

- The direct route matches (a).
- A design where Claude Code runs the agent loop and `agy` only supplies the model matches (b).
- A design where `agy` runs its own loop and Claude Code shows it, or calls it as a subagent, matches the permitted examples.

### What agy offers

Probes against `agy` 1.5.23, without a prompt, showed:

- `agy acp` answers `initialize` and `session/new`. It lists models, thinking levels, modes, resume, fork, close and image input.
- It reports a `systemPrompt.append` extension. The reply has no replace option.
- It connected a stdio MCP server passed in `session/new` and called `tools/list`.
- `agy usage` reports quota without a model call.
- The `init` event of print mode lists 60 built-in tools. A custom agent with `tools: []` still showed 60. The probe does not show whether the model can call them.

No probe ran a prompt turn, because the weekly Gemini allowance reached 0% on December 3. It resets on December 8 at 06:08 UTC.

## 2. Options

| | A. Direct route | B. `agy -p` as subagent or tool | C1. ACP, `agy` runs the loop | C2. ACP, Claude Code runs the loop |
| --- | --- | --- | --- | --- |
| Terms, as read above | (a) forbids it | Permitted example | Closest to a third-party UI | (b) forbids it |
| Model picker, alias, effort | Yes | No, the caller names the model | Yes | Yes |
| Who runs the tools | Claude Code | `agy` | `agy` | Claude Code |
| Claude Code hooks on each tool call | Yes | No | No, use `agy` hooks | Yes |
| Permission prompts in Claude Code | Yes | No | No, Turbo allows all | Yes |
| Claude Code's MCP tools and skills | Yes | No | Through MCP servers and `agy plugin import claude` | Yes |
| Images | Yes | No, text blocks only | Yes | Yes |

Recommendation: C1 for the picker, B for delegation. C2 gives every Claude Code feature, but it matches the wording of (b). One doubt stays for C1: Leverframe serves it through the Messages API, and (b) also names an "inference backend".

### What a Leverframe cache can do in front of agy

Leverframe made the ChatGPT route reliable through a stable wire prefix and the `session-id` header (`docs/backend-caching.md`, section "ChatGPT plan route and cache affinity"). Leverframe writes that wire request itself. With `agy`, the `agy` binary writes the wire request, so the same method does not apply.

Leverframe can still lower the number of misses:

- Keep one live `agy` session per conversation and send only new text.
- Keep model, effort and MCP tool list fixed within a session.
- Keep large repeated tool output out of the prompt.

Leverframe cannot restore an entry that Google dropped. Keep-warm requests stay forbidden by the project invariants.

## 3. Design of option C1

```text
Claude Code -- Messages API --> Leverframe proxy -- ACP, stdio --> agy acp --> Google
     ^                               ^                                |
     |-- text, thinking, tool lines -|-- session/update ---------------|
```

1. A new provider `antigravity-cli` implements the AI SDK `LanguageModelV4` interface. The picker, aliases, routing and usage logs then work as for other providers.
2. The catalog comes from `agy`. For each entry of the `model` option, Leverframe calls `session/set_config_option` and copies the reported `thought_level` values and default. No model names, effort tables, prefix filters or id parsing. The scheduled model refresh keeps the list current, as for ChatGPT and OpenCode.
3. Each Claude conversation thread owns one `agy` session. Leverframe sends only the new user text. `agy` holds the history.
4. `agy` runs its own tools. Leverframe shows each tool call as a short text line in the stream.
5. Permissions always run as Turbo. Leverframe starts `agy acp --dangerously-skip-permissions`, which auto-approves every tool permission request. Google's settings page names Turbo as the `always-proceed` tool permission and does not say that the flag sets it, so the match is by behavior. It keeps the session mode on `default` and never selects `auto`, so no reviewer model spends tokens. If `agy` still asks, because a user ask rule matches, Leverframe allows that one call. `agy` deny rules of the user stay in force. [Settings](https://antigravity.google/docs/settings)
6. Compaction, rewind, edit or restart can break the match with the last known state. Leverframe then starts a new `agy` session and sends the history as one message.

Feature limits to accept: `temperature`, `max_tokens` and forced `tool_choice` have no ACP field. Claude Code's file checkpoints and hooks do not see edits by `agy`. This provider has no account pool.

### Out of scope

- Model filters. The picker shows what `agy` reports, and the owner selects favorites.
- Account rotation.
- Changes to `src/neutral-client-request.ts` or any cache file. The project invariants protect them.

## 4. Tasks

Every code task is one commit. The `adw-test-writer` agent writes the tests. Run GitNexus impact before each edit. The impact of `createAntigravityLanguageModel` is CRITICAL (11 symbols, 6 processes). Phase 2 adds a provider and leaves that function unchanged.

### Phase 0: Gates (after December 8, interactive, small prompts)

- [ ] **G-1** One ACP prompt that reads one file. Done when a redacted fixture holds the ACP messages.
- [ ] **G-3** Ask for a shell command and a file edit in Turbo. Done when both run without a permission request and the usage shows no reviewer call. Depends: G-1.
- [ ] **G-4** Record usage for five short turns. Done when the record shows cache reads and the fixed overhead. Depends: G-1.

Stop rule: if G-1 fails, C1 is not possible. Use B.

### Phase 1: Interim fix on the direct route (approved, independent of Phase 0)

- [x] **T-101** Failing test: a late system message keeps `systemInstruction` byte-identical. File: `tests/antigravity-system-messages.test.ts`, which pins the current hoist. Done when it fails for that reason.
- [x] **T-102** Keep late system messages at their position as marked user text. File: `src/antigravity/provider.ts`. Depends: T-101. Done when T-101 and the repro pass. Review the lower instruction priority first.
- [ ] **T-103** Log a keyed digest of `systemInstruction`, `tools` and contents length per request. Done when a log line names the first changed section and holds no prompt text.
- [ ] **T-104** Compare one day of normal work before and after. Depends: T-102, T-103. Done when `docs/backend-caching.md` holds both cache-read shares.

The tool-list change stays open in Phase 1. Gemini has no append-only tool item that this research found.

### Phase 2: ACP client

- [ ] **T-201** JSON-RPC line codec with size limits. File: `src/antigravity-cli/rpc.ts`. Done when tests cover split, oversized and malformed lines.
- [ ] **T-202** Process owner: find `agy`, check the version, start, stop, kill on abort. File: `src/antigravity-cli/process.ts`. Depends: T-201. Done when no child remains after a cancelled fixture run.
- [ ] **T-203** Session calls: initialize, new, set model, prompt, cancel, close. File: `src/antigravity-cli/session.ts`. Depends: T-202. Done when the G-1 fixture replays.
- [ ] **T-204** Catalog from `session/new` and `session/set_config_option`. File: `src/antigravity-cli/catalog.ts`. Depends: T-203. Done when the fixture models and efforts pass through unchanged, an invented model in the fixture also appears, and the discovery deletes its own `agy` session.

### Phase 3: Session bridge

- [ ] **T-301** Map `session/update` events to text, thinking and tool lines. File: `src/antigravity-cli/updates.ts`. Depends: G-1. Done when the fixture replays.
- [ ] **T-302** Answer permission requests with a one-time allow. File: `src/antigravity-cli/permissions.ts`. Depends: T-201. Done when a fixture request gets `allow_once` and never a lasting rule.
- [ ] **T-303** History delta: append, or new session. File: `src/antigravity-cli/history.ts`. Done when tests cover append, compaction, rewind and restart.
- [ ] **T-304** Subagent entry for option B: a Claude Code agent that runs `agy -p` with a named model. Done when the owner starts it once and reads the result.

### Phase 4: Provider

- [ ] **T-401** `LanguageModelV4` streaming for text, thinking, tool lines and usage. File: `src/antigravity-cli/provider.ts`. Depends: T-203, T-301, T-302, T-303. Done when the fixture stream passes and missing cache counts stay unknown.
- [ ] **T-402** Template, add menu, refresh, factory branch and picker entry, with the ChatGPT plan and OpenCode paths as the model. `agy` owns the login, so Leverframe stores no Google token. Files: `src/registry/refresh-models.ts`, `src/provider-templates.ts`, `src/language-model-factory.ts`, `src/patcher.ts`. Depends: T-204, T-401. Done when the picker fixture lists the models and their efforts.
- [ ] **T-403** Map quota, sign-in and missing-binary errors to clear messages. File: `src/upstream-error.ts`. Depends: T-401. Done when each error has a test.
- [ ] **T-404** Interactive check by the owner: tool call, subagent, effort change, resume, compaction, image. Depends: T-402. Done when `docs/ANTIGRAVITY-VERIFICATION.md` holds each result.

### Phase 5: Retire and document

- [ ] **T-501** Move the `neon` and `carbon` aliases to the new provider. Depends: T-404 and owner approval. Done when both aliases resolve to `antigravity-cli`.
- [ ] **T-502** Remove the direct route: `src/antigravity/`, `src/oauth/antigravity*.ts`, their call sites and tests. Use one commit, so one `git revert` restores it. Depends: T-501 plus one week of use. Done when all checks pass.
- [ ] **T-503** Fix the stale documents in section 5. Done when each row has its action. Rows about the direct route wait for T-502.

Checks before each commit: `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm check:package`, and GitNexus `detect-changes`.

Git-first assessment: the task adds a backend, so a revert does not solve it. The direct route spans several commits mixed with account-pool work. One removal commit is safer than reverting them.

### Status, December 3, 2026, 17:50

The code for T-201 to T-204, T-301 to T-303 and T-401 to T-403 exists. Its tests are in progress, so the boxes stay open. A live check in a temporary home added the provider, listed eight models with their efforts and received one Hydrogen answer. That turn reported 16,623 input tokens for a one-line prompt.

Differences from the design above:

- Tool calls appear as thinking lines, not answer text. A subagent result then stays free of them.
- `agy` reports a used-up quota as answer text with `stopReason: end_turn`. The provider turns a turn that contains only such a notice into HTTP 429.
- Leverframe passes Claude Code's system prompt through `systemPrompt.append`. Nobody has checked its effect on the answers.
- `agy` keeps one saved conversation per Leverframe session in its own history.

### Status, December 3, 2026, evening: gaps closed

Two known gaps had a cause in the code.

- A quota notice before a thought or a tool call went out as answer text. The stream now writes such a notice as a thinking line. A notice that ends the turn without token usage becomes HTTP 429 `RESOURCE_EXHAUSTED` when it names a quota or limit. Any other notice becomes HTTP 502. Leverframe reads the reset time from "Resets in 109h26m30s".
- A restarted session lost earlier images, because the history went over as text. `agy acp` 1.5.23 offers `session/resume`, and a local check showed it works across processes without a model call. Leverframe now closes an idle session with `session/close` and resumes it on the next turn. The text history remains for compaction and rewind, and it now carries the images as image blocks.

Process lifetime follows the `x-claude-code-agent-type` header that Claude Code sends. A `main` request keeps `agy` running for 15 minutes, since Google's cache is empty after that. A subagent request closes `agy` right after its turn. Leverframe remembers a closed session for 24 hours.

Each `upstream_error` entry in `inference-requests.jsonl` now carries `retryAfterMs` and `resetAt` when the provider states a reset time.

Not checked live: a resume after a real turn, and whether `systemPrompt.append` survives a resume.

Two review rounds (Sol, then Luna) led to these fixes.

- A notice that moved to a thinking line still fails the turn when agy reports no token counts. An empty usage object counts as no usage.
- The history check covers answers and tool turns, not only user input. After each turn Leverframe remembers the hash of the answer `agy` streamed. An answer from another model in between forces the full history into a new session.
- A request without a Claude Code session id runs once and shares no `agy` session.

Known gaps, left open on purpose:

- ACP has no output limit, so `max_tokens` from Claude Code has no effect on `agy`.
- PDFs and images given by URL reach `agy` as a placeholder or not at all.
- After a cancelled turn, `agy` keeps its own partial turn, as it does when a person presses Esc in `agy`.
- The OpenAI chat route does not pass the agent type, so such a request keeps `agy` warm.
- The thread table has no size limit. Entries expire after 24 hours.
- Leverframe stops only the `agy` process. Nobody has checked whether `agy` stops its own tool processes.
- Nobody has checked whether `inputTokens` from `agy` includes cached tokens.

### Status, December 4, 2026: context limits, hardcoding and Turbo

Probes ran against `agy` 1.5.24 without a prompt. Scripts and output are in `experiments/antigravity-agy-probe/` (`discovery_probe.py`, `resume_probe.py`, `mode_probe.py`).

Findings:

- Every `antigravity-cli` model has no context window. `src/antigravity-cli/catalog.ts:25` sets `contextWindowUnconfirmed: true`, and tux shows all eight models that way. `src/patcher.ts` then sends no `context` entry for these models, so Claude Code uses its built-in default window.
- `agy` does report the window. The ACP notification `session/update` with `sessionUpdate: "usage_update"` carries `size`. The `agy` changelog says agy sends it when a session starts or reloads, after each model call, and after a model or thinking level change. `src/antigravity-cli/updates.ts` ignores it.
- `agy` sends the value only when it changes. Measured sizes: Gemini 4 Neon, Carbon, Hydrogen and the three Orchestrators 1,048,576. Claude Opus 5.5 and Claude Sonnet 5.5 1,000,000. The thinking level did not change the size. The notification arrives after the `session/set_config_option` reply, so the discovery loop in `catalog.ts:38-41` cannot read it without waiting.
- `session/resume` resets the model to the account default and sends that default's size again.
- The `session/new` result has a `models` block with ids and names only, no limits.
- An isolated `agy acp` run with `agentMode: "auto"` in its settings started the session in mode `default`. ACP sessions in 1.5.24 do not take the CLI agent mode. Leverframe never reads or sets the ACP `mode` option, so "never Auto" holds only through current `agy` behavior.
- `agy acp` rejects `--settings`, and `_meta.antigravity` accepts only `systemPrompt.append`. The flag and the user's global `settings.json` are the only permission controls.

Hardcoding outside `src/antigravity-cli/` (audit, checked by the lead):

- The direct route drops every model whose id does not start with `gemini-` (`src/antigravity/models.ts:11`) and labels all models Gemini and Google (`:19`). T-502 removes this route.
- Effort allow-lists ignore what the provider reports: `src/registry/anthropic-model-list.ts:4`, `src/reasoning-capability-detection.ts:46-47`, `src/patch-model-options.ts:7-8`. The last one matches the effort names Claude Code knows, so it may be a client constant.
- Name rules decide features: `src/reasoning-capability-detection.ts:58-66`, `src/language-model-builtins.ts:38,65`, `src/openai-chatgpt-plan-transport.ts:13`, `src/constants.ts:59-61`, `src/free-models.ts:5`, `src/cli-switchyard-menu.ts:8-15`.
- `src/data/model-incompatible.json` holds 42 static deny entries, loaded by `src/model-compatibility.ts:3`.

### Phase 6: agy context limits and mode guard

- [x] **T-601** Failing tests: discovery returns each model's `size` from `usage_update` as `contextWindow`, and a model without a fresh notification takes the last reported size. Files: `tests/antigravity-cli-catalog.test.ts`. Done when the tests fail for that reason.
- [x] **T-602** Track the last `usage_update` size per discovery session and wait a bounded quiet period after each model switch. Files: `src/antigravity-cli/catalog.ts`, `src/antigravity-cli/process.ts`. Depends: T-601. Done when T-601 passes and a model stays unconfirmed when `agy` never sends a size.
- [x] **T-603** Failing test, then fix: after `session/new` or `session/resume`, Leverframe switches a reported mode of `auto` or `plan` to `default` before the prompt. File: `src/antigravity-cli/threads.ts`. Done when the test passes and a `default` session sends no extra call.
- [ ] **T-604** Optional, owner decision: read `usage_update` during turns and update a cached window that differs. Files: `src/antigravity-cli/updates.ts`, `src/antigravity-cli/register.ts`. Done when a changed size reaches the registry once.
- [ ] **T-605** Live check on the MacBook and tux after install: refresh the provider and check the eight windows in `providers.json`. Depends: T-602.

Status, December 4, 2026, evening: T-601 to T-603 are complete. Discovery also waits for the startup report from `session/new` before the first model. The 60 second limit applies to each discovery step, so a larger catalog does not time out, and a timeout cancels the size wait. Session cleanup has its own 10 second limit. Attribution still depends on timing, because ACP notifications carry no request id. The quiet period is 1,000 ms against a measured 0.22 s. T-604 would update a wrong window during turns. A live discovery against `agy` 1.5.24 gave the eight expected windows in 10.5 seconds.

The hardcoding outside `src/antigravity-cli/` needs its own plan. The direct-route rows wait for T-502.

## 5. Stale content

| Place | Problem | Action |
| --- | --- | --- |
| `docs/ANTIGRAVITY-INTEGRATION-DESIGN.md:10`, `:35` | Forbids a Google CLI | Mark as overruled on December 3 |
| `docs/ANTIGRAVITY-INTEGRATION-DESIGN.md:24` | Says one account. The code supports several (`src/antigravity/auth.ts:11`) | Correct |
| `docs/superpowers/plans/2026-12-01-antigravity-discovery-caching.md:5` | Says installed app metadata. The code reads a public manifest (`src/antigravity/client-identity.ts:6`) | Correct |
| `docs/superpowers/specs/2026-12-01-antigravity-discovery-caching-design.md:9`, `:17` | Says the catalog lacks Neon and Carbon | Mark as superseded |
| `docs/backend-caching.md:48` | Says the catalog has no effort levels. The last section of the same file says it does | Correct |
| `docs/backend-caching.md:188` | Says nobody has measured cache-hit rates | Add the table from section 1 |
| `docs/MODEL-ROUTING.md:420` | Says effort comes from id suffixes. `src/antigravity/models.ts:38` uses provider groups | Correct |
| `src/antigravity/client-identity.ts:6` | Reads the arm64 Mac manifest on every platform, then reports the local platform | T-502 removes it |
| `src/antigravity/http.ts:28` | `googleRequestSignal` has no use outside its file | Drop the export, or leave it for T-502 |

The scan covered Antigravity mentions in `src`, the main documents and unused exports in the Antigravity folders. It used text search, not a full dead-code analysis.

## 6. Documentation style

The linked `BRAIN.md` is a memory format for an agent. It does not define style for technical documents. These parts apply here:

- Final-state questions: coherent, operational, secure, data flows, fit to show a senior engineer.
- Seed rules for `LEARNINGS.md`: under 12 words, works across domains, names a visible failure, expands into reasoning.

One conflict: it asks for metaphors. The owner's rules ask for plain, literal English. This plan follows the plain-English rule.

Check of the current Antigravity documents against the questions: the documents disagree with the code or with each other in section 5, so "coherent" fails. "Operational" is open, because `docs/ANTIGRAVITY-VERIFICATION.md` still lists tool continuation and resume as unchecked.

Proposed seeds for `LEARNINGS.md`:

| Seed | Failure when ignored |
| --- | --- |
| "Late changes at the prompt start discard the cache." | Cache reads drop after each system reminder |
| "Measure provider counters before naming a cache cause." | A fix ships and the quota still drains |

## 7. Risks

| Risk | Probability | Impact | Mitigation |
| --- | --- | --- | --- |
| Google treats C1 as an "inference backend" | Unknown | High. The terms name suspension of Antigravity access with an appeal, and no effect on the broader Google account | The owner decides with the quotes in section 1. Unmodified binary, single user, no rotation |
| `agy` runs commands and edits without any prompt, on the full filesystem | Certain, the owner chose Turbo | High | The owner accepts this. User deny rules in `agy` stay in force |
| The `agy` system prompt and user skills raise the token cost | High | Medium | Gate G-4, then a separate customization folder if the login still works |
| `agy` updates itself and changes the protocol. The MacBook moved from 1.5.21 to 1.5.23 during this work, and tux has 1.5.22 | High | Medium | Version check at start, recorded fixtures |
| Cache misses continue after pauses over 5 minutes | High | Medium | None on the client side. Report real counters |

## 8. Estimate

22 tasks including 3 gates. Two are complete. Complexity: high. Phase 0 decides whether the rest is possible. T-303, T-401 and T-502 will take longer than five minutes and need a split after the gates.
