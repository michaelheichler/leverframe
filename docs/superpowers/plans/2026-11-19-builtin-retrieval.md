# Built-in automatic code retrieval

The plan starts from `main` at `501fbd2`. Let `R` stand for `/Users/michael/Development/projects/leverframe`. Commands below run from `$R` or from an isolated implementation worktree at that revision.

## Decision

Leverframe owns retrieval. On each new human prompt, the patched Claude Code client asks its local Leverframe process for relevant code. If there is a good match, the client appends a small evidence block to that prompt before committing the turn to conversation history. On a miss, it sends the original prompt unchanged.

**Run the lookup on every new human prompt, not on every API request.** A second prompt can change the task or refer to work completed since the first. A pure tool-result turn adds observations, not a new request from the user. Reranking there would add latency and repeated input without a new question. Retries, resume, background work and compaction are not prompt submissions either.

Retrieval is on by default for supported Leverframe launches. Provide one launch setting to turn it off, including for the baseline arm. The design uses no hook, MCP registration, tool choice, Redis, embedding service, model call or provider probe. The only retrieval traffic is local IPC, and a launch-bound capability authenticates it. The selected provider receives the packet as part of the user's ordinary inference request, not through a separate request.

## Why this replaces the earlier plan

- In `$R/docs/retrieval-pilot/results-2026-11-19.md`, Luna never called either retrieval tool. All three calculator runs passed 32 tests. On the larger snapshot, every run located the two named functions with its first shell command. Neither result measures the benefit of supplying useful code automatically.
- The three November 19 research reports distinguish finding code from saving money. A pushed package of about 14,000 tokens reduced search commands but raised modeled cost by 33% to 42% at a tenth-price cache read. Three candidate functions at about 1,200 tokens cost between 12% less and 5% more than no evidence. Those are results on other scaffolds, not a promised saving here. Start much smaller: **1,536 UTF-8 bytes**, not 1,536 tokens.
- Supersede the delivery and adoption phases of `$R/docs/superpowers/plans/2026-11-19-retrieval-cache-alignment.md`. Do not preload MCP definitions, require a model to request snippets, add a frozen repo map, or register a tool by default. Leave the existing opt-in stdio command compatible. Its presence or absence must not affect built-in retrieval.
- Keep the earlier plan's full-workspace localization benchmark, file revision checks, small deterministic results, separate warmed sessions, route-specific accounting and cost per resolved task. Keep the ChatGPT plan cache-health gate for interpreting measurements on that route. Do not use historical cache failures to score retrieval.
- The earlier rule that evidence belongs only in tool results applied to the tool-based design. Here it belongs at the end of the **new human message**, never in system text, developer instructions, tool definitions or an older message. Do not fabricate a tool call to carry it.

## What the installed client establishes

I inspected the embedded JavaScript in `/Users/michael/.local/share/claude/versions/2.1.325-catalogue-20261117`, the target of the installed `claude` symlink. These are landmarks in that build, not names or byte offsets to hard-code.

1. The ordinary prompt builder `mn` constructs `tt=Ie({content:Pe,uuid:Q,...})`. It returns both `messages:[...Tt,tt,...y]` and `promptRow:{message:tt,unframed:ze}`. That is a real conversation row with a UUID. It is not only a string composed for one HTTP request. The ordinary builder is distinct from the slash-command builder, which also emits `tengu_input_prompt`. That telemetry string alone is not a safe anchor.
2. The surrounding async input path can still rewrite that row. In particular, `gn` assigns to `y.message.content` from the unframed input. Inserting text into the original composer string or blindly appending inside `mn` is too early.
3. Use a two-part transform. Identify the ordinary row where `mn` creates it, with transient object identity or its UUID scoped to that submission. At the successful return of async `MXt`, **after** `Coo` and `Or` finish screening and rewriting the submission, find that same row in the final result. Only then await the local lookup and append a final ordinary text block to its final content. Preserve text, images, existing blocks, order, UUID and metadata. Do not select “the last user message”. There can be other user-shaped rows in the batch. If the transform cannot establish identity, origin or permission, leave the result alone.
4. The interactive caller, visible near byte `321043689`, awaits `MXt`, appends `ps.messages` to `en`, then passes that batch to `Ht`. The other inspected caller near `309509480` takes `MXt`'s rows through `fK(h,De)`, snapshots the conversation as `Qe=[...s]`, records it through `Ae.record()` on the persistence path, and builds the query with `messages:Qe`. Multiple raw binary matches exist. Match structure in the extracted module graph, not occurrences across the executable.
5. **Verdict:** the source supports client-owned replay. A text block on the committed row travels with ordinary history. There is no reason for the proxy to reconstruct it on subsequent tool turns. Source inspection does not establish that every serialized provider prefix is identical, or that an arbitrary attachment type survives transcript reload. Use an ordinary text block, not a custom attachment or a privileged system reminder. Phase 0 must demonstrate replay, including resume, on captured bytes before this becomes a shipping assumption. Compaction and explicit history edits can legitimately start a new prefix. Do not restore evidence they removed.

The picker provides a transport precedent, not the injection site. `$R/src/patch-transforms-picker.ts` reads `LEVERFRAME_CONTEXT_SELECTION_BASE_URL` and `LEVERFRAME_CONTEXT_SELECTION_TOKEN`, checks for numeric loopback, and fetches `/v1/leverframe/context-selection` with a bearer token and redirects disabled. `$R/src/claude-http-launch.ts` sets the origin to the local proxy port, supplies the handle token and excludes loopback from proxying. Copy those safeguards. **Do not copy the picker's fallback to `ANTHROPIC_BASE_URL` or `ANTHROPIC_API_KEY`.** Retrieval must never send a prompt to a configured upstream endpoint by mistake.

## Ownership and gates for every phase

- Opus writes the backend code. `adw-test-writer` writes the tests before production edits. A separate Opus at medium effort runs QA. The lead drives real interactive sessions. No agent drives headless Claude or runs live provider smoke tests.
- Use a separate worktree. Set temporary `HOME` and `LEVERFRAME_HOME` before imports or path resolution in development tests and QA. Inject a fake keyring. Assert every fixture write stays inside the temporary roots. Do not patch the installed executable, write to the live registry or change live credentials.
- Start each phase by reading its files and the applicable contracts at the worktree revision. Before editing existing symbols, check graph freshness and run `node .gitnexus/run.cjs impact <symbol> --direction upstream --repo .`. Report callers, processes and risk. Warn before editing on HIGH or CRITICAL. Investigate UNKNOWN with source checks. At inspection, `.gitnexus/meta.json` named `cb43e3d`, not `501fbd2`. Refresh the development index before trusting it. This contributor requirement is **not** a product dependency.
- Before any authorized commit, run `caliber refresh`, inspect `git status` and the diff, then run `node .gitnexus/run.cjs detect-changes --scope all --repo .`. Resolve partial, truncated or unexplained empty results. Use `--scope compare --base-ref main` for final review. Do not publish, install globally or bump the version as part of this plan.
- Leave `$R/src/neutral-client-request.ts`, existing provider cache files and their call sites unchanged. Do not change provider retry, routing, authentication, cache directives or compaction to make a retrieval test pass. The new on-device **retrieval** store is separate from these caches.

## Phase 0. Prove replay and the Node floor

**Goal:** remove the two assumptions that could invalidate the architecture before building an index.

**Files:** `$R/package.json`, `$R/.github/workflows/ci.yml`, `$R/src/claude-bundle-native.ts`, `$R/src/claude-model-integration.ts`, `$R/src/patch-transaction.ts`. The new tests are `$R/tests/retrieval-client-replay.test.ts` and `$R/tests/retrieval-sqlite-floor.test.ts`.

- [ ] Have the test writer capture minimal, sanitized prompt-builder, rewrite and commit fixtures from 2.1.325. Exercise the extracted module graph in memory with network fallback disabled. Never treat a marker found in an old binary section as proof of an active site.
- [ ] Use a fixed sentinel packet and a local recording transport. Submit one human prompt, one tool result and a second human prompt. Change the fake retriever between steps. Reload the transcript and continue. Check packet bytes and count, human text, image order, row UUID and lookup count. Include interrupted, rewritten, blocked and queued prompts. Use a disposable client copy and a lead-driven interactive loopback session if a fixture cannot establish persistence.
- [ ] Check the minimum Node runtime with an actual FTS query. `package.json` currently says `>=22`. That floor is too low. `node:sqlite` arrived in 22.5 and stopped requiring its enabling flag in 22.13. Having the module does not imply having FTS5. The upstream `deps/sqlite/sqlite.gyp` for [22.15.0](https://github.com/nodejs/node/blob/v22.15.0/deps/sqlite/sqlite.gyp) lacks `SQLITE_ENABLE_FTS5`. The [22.16.0 build](https://github.com/nodejs/node/blob/v22.16.0/deps/sqlite/sqlite.gyp) includes it, as does 22.23.4. The supplied runtime check covers 24.22.2. No Node 22 executable was present in the inspected NVM installation.
- [ ] Target official Node 22 LTS from 22.16.0 and test supported newer lines. Do not claim support for an intervening untested major or a distributor build without FTS5. Update the engine range, CI minimum and installation docs together once the minimum binary passes. Lazy-load SQLite in the worker so a nonstandard build can still launch Claude without retrieval. Do not download an extension or install a fallback database.

**Verification:** on the proposed minimum and on 24.22.2, run `pnpm build` and `pnpm exec vitest run tests/retrieval-sqlite-floor.test.ts tests/retrieval-client-replay.test.ts`. The floor test must create an FTS5 table in `:memory:`, insert text, run `MATCH`, order by `bm25()` and check the ranked result.

**Done when:** QA records the tested Node versions and a replay trace showing one lookup per accepted human submission, zero on tool-only turns, and identical sentinel bytes after restart with the retriever unavailable. If replay fails, stop and find the actual committed row. Do not compensate in the proxy.

## Phase 1. Build the private workspace index

**Goal:** retrieve relevant locations beyond the current 256-path scan, without storing a searchable plaintext copy of the workspace on disk.

**Files:** `$R/src/retrieval/workspace-files.ts`, `$R/src/retrieval/workspace-retriever.ts`, new `$R/src/retrieval/workspace-index.ts` and `$R/src/retrieval/index-store.ts`. Use `$R/src/context/evidence-store.ts` and `$R/src/context/workspace-digest-key.ts` as storage precedents, not as tables to repurpose.

- [ ] Bind the workspace to the trusted launch root, not a path in a callback body. Apply the effective workspace and client read permissions before indexing and again before delivery. A privileged parent process must not read around the child sandbox. If a rule would prompt or deny, or Leverframe cannot represent it safely, exclude the file. Do not start a background scan before Claude Code establishes workspace trust.
- [ ] Reuse the current reader's canonical root, path component checks, file identity checks, no-follow open, 64 KiB file cap, UTF-8 validation and secret-file exclusions. Exclude ignored, generated, vendor, hidden and credential material. Git's tracked and staged inventory is useful when available. Do not require an external indexing tool. For an untracked write or a workspace without Git, initially admit only eligible files positively observed through successful client file operations. Do not turn failed inventory discovery into an unrestricted directory walk.
- [ ] Use one local worker per active workspace, subject to a process-wide limit. Keep synchronous `DatabaseSync` work off the proxy event loop. Set SQLite temporary storage to memory. Index bounded overlapping line ranges with relative path, line span, SHA-256, path terms, identifier terms and code terms. Split camel case and snake case for behaviour queries. Weight path and definition matches above body mentions. Quote a bounded list of literal search terms for FTS and bind the query parameter. Never execute user-supplied FTS syntax or regex.
- [ ] Keep SQLite and its FTS tables in RAM. Persist a **versioned encrypted snapshot of per-file index records**, not a plaintext SQLite database plus encrypted snippets. FTS postings, paths and vocabulary can disclose source too. Store one cache file under `getAppHome()/retrieval/<keyed-workspace-id>/`. Derive a retrieval-specific encryption key, use authenticated encryption with workspace and format version bound to the record, and use private directories, strict reads, locking and durable atomic replacement. A keyring outage means RAM only. Authentication failure means discard the snapshot, not trust partial data.
- [ ] Hash current eligible bytes before importing a saved file record. A matching mtime, commit or path is not sufficient. On edit, rename, removal, permission change or schema change, invalidate the affected rows. Before returning a location, reopen and hash the eligible file and take the snippet from those same bytes. Drop stale hits and queue a refresh. A newer revision never changes a packet already sent.
- [ ] Start with a five-minute idle worker lifetime, a 32 MiB snapshot limit per workspace and a 30-day expiry, following the evidence store's scale. Bound total disk use, worker memory, queued refreshes and concurrent readers. Give the worker a cancellable, batched scan. A cold query may return no packet rather than wait for a full scan. Report coverage and skipped files locally rather than silently reintroducing an alphabetical cutoff.

**Tests by `adw-test-writer`:** eligible hit after path 256, cold and warm results, unchanged hash reuse, same-size edit with preserved mtime, new write, deletion, symlink swap, ignored and denied files, non-Git mode, dirty worktree, corrupt ciphertext, wrong key, keyring outage, concurrent writers, idle eviction, quotas and no plaintext markers in files or SQLite sidecars.

**Verification:** `pnpm exec vitest run tests/workspace-index.test.ts tests/retrieval-index-store.test.ts tests/workspace-retriever.test.ts tests/retrieval-command.test.ts`. Benchmark the existing exact search and the new index on the same pinned workspace. Record cold build time, warm latency, peak memory, disk bytes, file Acc@1/5 and definition rank. Use pre-change revisions for historical tasks so answers do not leak into the index.

**Done when:** the index finds the after-256 fixture, no unauthorized or stale bytes escape, and a second launch reuses only verified records without another dependency.

## Phase 2. Rank observations and render the packet

**Goal:** improve the next lookup while the agent works, without keeping a tool transcript or rewarding a file merely because retrieval suggested it.

**Files:** new `$R/src/retrieval/turn-signals.ts`, `$R/src/retrieval/rank-locations.ts`, `$R/src/retrieval/render-packet.ts` and `$R/src/retrieval/gitnexus-signal.ts`. Keep `$R/src/retrieval/stdio-server.ts` out of the runtime path.

- **Moved to Phase 3:** Wire the client-history and proxy observers when the launch and session context are available.
- [ ] A successful **Read** gives its path or range a small boost. A successful **Edit or Write** invalidates the old hash immediately and gives the verified new version a stronger boost. A successful **Grep** contributes a few literal identifier or word terms and confirmed result paths, not an executable pattern. A **failed test** contributes only recognized workspace-relative paths, line numbers and bounded diagnostic terms from its result. Do not treat arbitrary shell output as file authority. Never retain raw commands, output, prompts, credentials or source in the signal log.
- [ ] Start with fixed, testable bounds. Inspect at most 8 KiB of a result in memory, extract at most eight terms and four paths, keep at most 64 distinct observations for eight human turns, and halve their weight after four turns. Count a repeated signal once per path and turn. Use signals to reorder a lexical shortlist, not to admit unrelated files. Cap the combined boost to moving a result up two places. An exact eligible path match still wins. Keep observations in RAM. Persist verified code records, not a user's activity history.
- **GitNexus tie-breaker unavailable:** the local metadata confirms file hashes but supplies no supported symbol or definition record. Keep the metadata reader separate and do not pass a graph signal to ranking.
- **Lexical recall decision:** keep Porter stemming and the best chunk per file. Weight test and documentation paths by 0.5 in SQL before LIMIT 64, except for explicit test or documentation queries. Do not boost a repository-specific source directory, cap directories, or exclude Markdown.

**QA comparison, 2026-11-20.** Historical QA used 13 source-target prompts. Cells show file hits at 3 / 12, not percentages. Held means the five held-out source prompts.

| QA variant | Full | Full held | src | src held |
|---|---:|---:|---:|---:|
| Baseline | 1/5 | 0/2 | 5/9 | 3/4 |
| Test/docs ×0.5 or ×0.25 | 6/7 | 3/3 | 5/9 | 3/4 |
| Test/docs ×0.75 or src ×1.25 | 4/6 | 1/3 | 5/9 | 3/4 |
| src ×1.5 | 5/7 | 2/3 | 5/9 | 3/4 |
| src ×2 | 6/7 | 3/3 | 5/9 | 3/4 |
| Top-level cap 2 | 1/2 | 0/0 | 4/4 | 2/2 |
| Top-level cap 4 | 1/6 | 0/3 | 5/5 | 3/3 |
| Top-level cap 6 | 1/6 | 0/3 | 5/6 | 3/3 |
| Two-level cap 2 | 1/5 | 0/2 | 4/5 | 2/2 |
| Exclude Markdown | 1/5 | 0/2 | 5/9 | 3/4 |
| Exclude Markdown plus ×0.5 | 6/7 | 3/3 | 5/9 | 3/4 |

**Fresh paired SQL comparison:** Node 26.13.1, identical admitted records in both arms, 64 chunks before file deduplication, 3 warmups and 30 timed queries per prompt. This isolates the SQL prior, not worker IPC. Unlike historical QA, the selected prior does not demote every Markdown file.

| Corpus and arm | Original 13 | Held 5 (subset) | New test/docs 5 | All 18 | Warm p50 |
|---|---:|---:|---:|---:|---:|
| Full (978), before | 1/5 | 0/2 | 3/4 | 4/9 | 2.233 ms |
| Full, after | 5/7 | 3/3 | 3/4 | 8/11 | 2.185 ms |
| src (386), before | 5/9 | 3/4 | 0/0 | 5/9 | 0.567 ms |
| src, after | 5/9 | 3/4 | 0/0 | 5/9 | 0.600 ms |

New prompts and verified targets, fixed before scoring. The ranks below were identical in both full-corpus arms. All five targets are outside src, so neither src-only arm can return them.

| Prompt | Target | Rank |
|---|---|---:|
| Which test checks a workspace file swapped for an outside symlink? | `tests/workspace-index.test.ts` | 1 |
| Which test refuses a symlink at the encrypted snapshot path? | `tests/retrieval-index-store.test.ts` | 1 |
| Which docs describe retrying a wrapped upstream outage without changing the serialized body? | `docs/TRANSPORT-CONTRACTS.md` | 1 |
| Which docs describe free-only filtering and template alias discovery for Zen? | `docs/PROVIDER-CONTRACTS.md` | 4 |
| Which test checks exact replay after temporary account authentication failures? | `tests/account-pool-transient-auth-retry.test.ts` | outside 12 |

The prior improved implementation recall without moving the five explicit test/docs queries. This set does not measure implicit requests for documentation. One explicit test query still missed the top 12. These results support the ranking decision, not a Phase 2 runtime sign-off.
- [ ] Render at most three distinct locations. Put `relative/path:start-end` first and at most two short source lines beneath it. Label the block as untrusted workspace excerpts. Escape control characters and delimiter-like text. Use fixed separators, LF, deterministic tie breaks by relative path bytes and line number, and no timestamps, scores, absolute paths or session IDs. Cap the **whole block**, including label and framing, at 1,536 UTF-8 bytes. Drop complete low-ranked rows first. Never split a code point. Emit nothing for weak matches, already supplied unchanged locations with no new relevance, or a budget too small for one useful location.
- [ ] Freeze the result for that submission, including an empty result. Later prompts may get different results. History, continued tool calls and retries must never make Leverframe regenerate a packet.

**Tests by `adw-test-writer`:** each signal changes the intended rank, bounds and decay hold, errors and replay do not add weight, learned paths never bypass access checks, metadata alone never breaks ties, and missing graph support is byte-equivalent to baseline. Golden packet tests cover Unicode, hostile source text, long paths, deduplication, tie order, abstention and exact byte caps.

**Verification:** `pnpm exec vitest run tests/retrieval-turn-signals.test.ts tests/retrieval-ranking.test.ts tests/retrieval-packet.test.ts tests/retrieval-gitnexus-signal.test.ts`. Compare lexical-only and learned rankings on held-out behaviour prompts. Record snippet bytes as well as accuracy.

**Done when:** QA can explain why each result moved, reproduce the same bytes from the same inputs, and demonstrate that tools can teach the next prompt without adding evidence to a tool-result turn.

## Phase 3. Wire the local callback and patch

**Goal:** deliver one packet through the client on all launch paths, without depending on a provider, model favorite or hook.

**Files:** `$R/src/claude-http-launch.ts`, `$R/src/claude-endpoint-launch.ts`, `$R/src/http-proxy/proxy-server.ts`, `$R/src/proxy-handler.ts`, new `$R/src/retrieval/control-route.ts` and `$R/src/patch-transforms-retrieval.ts`. Register the site through `$R/src/patch-transforms.ts`, `$R/src/claude-model-integration.ts`, `$R/src/patcher.ts` and `$R/src/patch-reconcile.ts`.

- [ ] Observe completed tool-use and tool-result pairs. Use the patched client's existing history for direct launches. Where the proxy already sees those pairs, use a bounded, read-only observer before translation. Neither observer changes the request. Deduplicate by session and tool-use ID, including retries and repeated full histories. Scope learning to the trusted workspace and session.
- [ ] Add `POST /v1/leverframe/retrieval` on the existing launch-owned loopback listener. Use a dedicated ephemeral retrieval capability bound to the launch and workspace. Pass an explicit numeric loopback origin and capability to the child. Clear inherited retrieval credentials on nested launches. Never use provider credentials, put the prompt in a URL, follow redirects or accept an arbitrary callback host.
- [ ] Register the local handler alongside context selection in the MITM proxy and endpoint proxy, before generic forwarding. A direct endpoint launch may have no proxy handle. For that case use a launch-owned loopback control listener only, with the same handler and teardown. Do not redirect inference through it. `$R/src/server/router.ts` serves a separately configured provider server. Do not expose workspace reads on that server's general API or derive a workspace from a remote request.
- [ ] Validate method, local socket and Host, capability, request schema, body cap and response cap before doing work. Accept bounded query text and submission identity, never a caller-selected root or arbitrary file-read request. Use a short absolute deadline, initially 100 ms for the whole warm lookup, and a bounded queue. No retry on failure. Refused, busy, late, disabled or unavailable means unchanged user input. A late response must not attach to another turn. Close the listener, timers and worker with the child.
- [ ] Implement the Phase 0 verified transform. Gate on accepted human prompt mode and a nonempty text query. Reject meta, slash or local commands, pure tool results, synthetic continuations, background agents, replay, cancelled submissions and compaction. Preserve images and mixed content. Run even under `--bare`, with no hook config or MCP registration. A locally running patched Claude outside a Leverframe launch must make no callback.
- [ ] Register a separately diagnosed retrieval patch capability. Include its version in desired patch identity and semantic verification. Check the early return in `applyLeverframePatches`, the empty-model branches in `runPatchCommandV2` and `runLaunchPatchCheckV2`, and recovery-only routing. Retrieval must work for native passthrough with no favorites. Do not invent a fake model or destabilize the model picker to get a patch published.
- [ ] Require a unique structurally verified site in the extracted active modules. Test idempotence and detect a partial patch, not only a present comment. Preserve existing baseline, lock, journal, atomic publication and restore rules. For an unsupported or ambiguous bundle, do not write a guessed patch. Report retrieval unavailable once without blocking ordinary unmodified inference. Never fall back to a hook or proxy-side insertion.

**Tests by `adw-test-writer`:** all launch modes, no favorites, inherited env, off switch, wrong token, hostile host, redirect, oversized request or response, late response, child exit, direct endpoint without proxy, unknown anchor, duplicate anchor, partial integration, second application and restore. Assert zero callback traffic on a pure tool result and zero outbound network traffic from retrieval.

**Verification:** `pnpm build && pnpm exec vitest run tests/retrieval-control-route.test.ts tests/retrieval-launch.test.ts tests/patch-transforms-retrieval.test.ts tests/retrieval-client-replay.test.ts tests/patch-transaction-safety.test.ts tests/http-proxy-context-selection.test.ts tests/proxy-context-selection-endpoint.test.ts`.

**Done when:** each supported launch returns the same packet for the same workspace and query. Retrieval failures leave the original prompt intact and do not expose the callback to an upstream server.

## Phase 4. Prove transport and cache invariants

**Goal:** demonstrate that the only retrieval-induced wire change is new user content, and that no retry or continued tool turn pays for a changed old prefix.

**Files:** new `$R/tests/retrieval-route-replay.test.ts`, plus the existing Anthropic fidelity, OpenCode Go usage, ChatGPT plan append-only tools and transient retry tests. Update `$R/docs/TESTING.md` and `$R/docs/local-retrieval.md`.

- [ ] Capture requests at a fake upstream, not only at the callback. Run the same fixture with retrieval on and off. Compare system or instructions, tools and order, history before the new prompt, and transport identity. Check serialized packet bytes over prompt, tool result, second prompt, workspace edit and resume. Compare the **retrieval-induced** delta against the control so normal moving cache breakpoints are not confused with modified evidence.
- [ ] **Anthropic passthrough:** the sentinel occurs only in user text. Preserve native `cache_control` blocks and tool-result adjacency. Do not add a system reminder role, breakpoint or tool.
- [ ] **Translated OpenCode Go:** the sentinel remains user content after translation. There is no tool declaration, tool discovery, fabricated tool message or changed conversation-routing header. Keep fresh, read, write and reported allowance separate.
- [ ] **ChatGPT plan:** the sentinel occurs only in user input, never `instructions` or the leading developer message. Preserve `store:false`, full input, the absence of `previous_response_id`, stable cache key, existing session and thread affinity, and tool-continuation turn state. Leave append-only tool declarations at their existing default. Retrieval emits no `additional_tools`.
- [ ] Induce a supported transient retry against the fake transport. Compare complete serialized retry bodies and required headers byte for byte with the first attempt. Assert no second lookup, no extra inference request and no probe or keep-warm call. After explicit compaction, check only the surviving history. Never resurrect a discarded packet.

**Tests by `adw-test-writer`:** positive and empty packets on all three routes, multi-turn prefix comparison, resume with the index offline, exact retry replay and zero synthetic requests. Use fixture markers, not real workspace text.

**Verification:** `pnpm exec vitest run tests/retrieval-route-replay.test.ts tests/anthropic-cache-control-block-fidelity.test.ts tests/http-proxy-forward-anthropic-cache.test.ts tests/compatible-cache-usage-route.test.ts tests/openai-chatgpt-plan-append-only-tools.test.ts tests/account-pool-transient-auth-retry.test.ts`. Run `pnpm build`, `pnpm typecheck`, `pnpm lint`, `LEVERFRAME_SKIP_LIVE_PROVIDER_SMOKE=1 pnpm test` and `pnpm check:package`. Review the diff against `501fbd2` for protected files and call sites.

**Done when:** QA has three route traces, an exact retry comparison and a clean protected-file review. A cache hit is not proof of byte identity, and byte identity is not a guarantee that a provider will serve a cache hit.

## Phase 5. Measure useful work, not tool adoption

**Goal:** find out whether automatic packets help Luna solve behaviour-described tasks with less exploration and less spend per verified result.

**Files:** `$R/experiments/retrieval-pilot/`, `$R/docs/retrieval-pilot/`, `$R/src/retrieval/evaluation.ts`, `$R/src/retrieval-command.ts` and `$R/scripts/cache-session-report.mjs`.

- [ ] Reuse the pilot's interactive procedure with the **same patched client in both arms**. The only difference is automatic retrieval on or off. Use clean, separately committed copies of a nontrivial snapshot. No staged setup changes, retrieval MCP server, injected answer map or shared retrieval cache. Alternate arm order, warm independently, pin route, model, effort and Preserve prefix. Check isolation rather than assuming a fresh conversation proves it.
- [ ] Prepare a task with several plausible matches. Example user prompt: **“When a temporary sign-in outage interrupts a long coding session, the account remains unavailable longer than the notice says. Make it eligible again when the notice expires. A real rejected sign-in must still stop immediately.”** Use a fixture revision with that defect, a hidden acceptance test and known relevant ranges. Do not include file paths, exact identifiers or distinctive error strings in the prompt. Give a second behaviour-only prompt that depends on the first edit to measure learning.
- [ ] The lead runs `command claudeplus --bare --settings "$SETTINGS" --strict-mcp-config --mcp-config "$EMPTY_MCP" --disable-slash-commands --model luna --effort low --permission-mode acceptEdits` interactively from each run directory. Confirm this launcher points to the isolated candidate. Keep the pilot's enabled sandbox, `failIfUnavailable:true`, `allowUnsandboxedCommands:false`, `autoAllowBashIfSandboxed:true`, restricted filesystem, blocked reads and writes outside working directories, denied web tools and `GIT_CONFIG_GLOBAL=/dev/null`. Approve once when needed. Record approvals and UTC boundaries. Never use unrestricted permission mode to make retrieval work.
- [ ] Score with independent acceptance tests and verify the requested commit and its diff. A failed required commit is a failed run, even if the model prints the finish line. Match final usage events to session and phase, deduplicate retries for billing counters as appropriate, retain attempts, and separate background Haiku activity from Luna. Record packet offered or withheld, bytes, rank of the first relevant file, time to relevant read or edit, redundant reads, tool calls, first-text latency, fresh/read/write/output tokens and spend per resolved task. Production diagnostics need only counts, sizes, timing and reason codes. Never log prompts, paths, snippets, tokens or test output for retrieval telemetry.
- [ ] Begin with balanced feasibility pairs. A small pilot can reveal useless packets or latency, not establish savings. Preserve the evaluator's decision rule, which requires at least 30 distinct matched tasks per route, verified cache isolation, spend ratio at most 0.90, upper paired bootstrap spend-change bound below zero and lower resolution-change bound at least -0.05. Missing billing data stays unknown. Report plan allowance separately from dollars. If isolation is unknown, label the result inconclusive.
- [ ] Use ordinary session logs to check route health before attributing a difference to retrieval. In particular, keep the previous plan's above-90% Astra cache-read gate for ChatGPT plan cost claims. A noisy route does not block deterministic route verification. A lower search count without a correctness or cost result is not a win.

**Tests by `adw-test-writer`:** fixture scoring, failed-commit classification, per-phase session matching, missing counters, allowance accounting and exclusion of background traffic. Reuse the paired evaluator rather than introducing a second success rule.

**Verification:** `pnpm exec vitest run tests/retrieval-evaluation.test.ts tests/retrieval-command.test.ts`, then `leverframe retrieval evaluate --input "$PAIR_FILE"` for each homogeneous route group. Publish aggregate results, deviations and the default-off escape setting in the docs. Do not publish transcripts or workspace packets.

**Done when:** the lead can reproduce the task and acceptance checks, QA can account for each arm and each failed run, and the report distinguishes functional success, observed usefulness and demonstrated savings.

### Critical Files for Implementation

- `/Users/michael/Development/projects/leverframe/src/patch-transforms-retrieval.ts` (new)
- `/Users/michael/Development/projects/leverframe/src/patch-reconcile.ts`
- `/Users/michael/Development/projects/leverframe/src/claude-http-launch.ts`
- `/Users/michael/Development/projects/leverframe/src/retrieval/workspace-index.ts` (new)
- `/Users/michael/Development/projects/leverframe/src/retrieval/control-route.ts` (new)

#### Phase 1 follow-ups for Phase 2

QA round 2 on 2026-11-20 rated these items Low. Phase 2 picks them up.

1. The new 10 second git timeout in `workspaceGit` also applies to the existing exact retriever. Limit it to the index, or document it for both.
2. `index-store.ts` still decrypts and parses a snapshot on the main thread, about 26 ms at 8 MiB and 93 ms at 30 MiB per scan. Move the load into the snapshot worker.
3. Handles on one root share a single `querying` flag, so overlapping searches from two sessions get a cold answer.
4. The first handle's options apply to every later handle on the same root.
5. The store deletes an expired `snapshot` file but leaves its empty keyed directory behind.
6. `scripts/verify-package-contents.mjs` expects exactly two chunks, which breaks once `cli` imports the index.

#### Decisions (2026-11-20)

The user accepted the lead's recommendations on all three open questions.

1. Leverframe moves to the latest Node LTS, v26.13.1 (Lithium, a security release from 2026-11-10), because of security fixes. The engine floor becomes `>=26.13.1` after the Phase 0 FTS5 test passes on that binary. Both machines run v24.22.2 today, which predates the November security releases.
2. Outside a Git workspace, the first release indexes only files that the agent has successfully read or written.
3. The lead stops after a small balanced pilot and reviews packet quality with the user before the 30-pair cost study.

Staffing follows the user's agent rules. Astra at low effort writes the backend code, Opus at medium effort runs QA for at most two rounds, and `adw-test-writer` writes the tests.
