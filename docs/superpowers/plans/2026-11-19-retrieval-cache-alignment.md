# Retrieval and Cache Alignment Implementation Plan

> Agentic workers implement this plan phase by phase and track progress with the checkboxes. The adw-test-writer agent writes the tests before each implementation step. The implementer does not edit tests.

**Goal.** Make local retrieval cover the whole workspace, keep every route's prompt cache intact while it runs, and measure whether it lowers spend per resolved task.

**Architecture.** The stdio MCP server keeps a small, byte-stable tool surface. An in-memory candidate index replaces the 256-path scan. Each further idea runs as a separate arm that stays fixed for the life of a server process. Measurement uses offline benchmarks first, then ordinary interactive sessions read from local logs.

**Tech stack.** Node.js 22+, TypeScript, Git, Zod 4, Vitest, MCP TypeScript SDK 1.32.2. No new runtime dependency.

**Earlier documents.** [Local retrieval design](../specs/2026-11-19-local-retrieval-design.md), [Local retrieval plan](2026-11-19-local-retrieval.md), [OpenAI cache recovery plan](2026-11-19-openai-cache-recovery.md).

## Evidence keys

| Key | Source |
| --- | --- |
| R1 | `/tmp/lf-research/01-caching.md` (caching contracts per route) |
| R2 | `/tmp/lf-research/02-retrieval.md` (retrieval state, literature, GitNexus measurements) |
| R3 | `/tmp/lf-research/03-prior-research.md` (audit of the earlier Codex sessions) |
| BC | `docs/backend-caching.md`, working tree version on `fix/chatgpt-codex-backend` |
| LR | `docs/local-retrieval.md` |
| CC | Claude Code binary 2.1.325, strings read on 2026-11-19 |

A choice marked [inferred] is reasoning from the cited facts and has no direct measurement behind it. Copy the research files into the repo or a durable location before `/tmp` clears.

## Current state

- ChatGPT plan cache reads fell from 96 to 98% on the Codex backend (November 2 to 18) to 34% on the api.openai.com route of 0.5.7 (BC, section "ChatGPT plan route and cache affinity"). 96.7% of fresh OpenAI input tokens on November 19 were already in the previous turn prefix (R1 §7).
- An Opus agent is rebuilding the Codex backend route on `fix/chatgpt-codex-backend`. That work leaves the working tree dirty. This plan does not repeat it.
- Retrieval today is an opt-in stdio MCP server with `search_locations` and `read_source_range`. It matches exact path, basename or one identifier, scans only the first 256 eligible paths in alphabetical order, has no ranking and no index (R2 §2.1, §2.3). `src/retrieval/workspace-retriever.ts` applies the cap in `candidates.slice(0, MAX_PATHS)`.
- The evaluator gate needs 30 pairs and has no importer from usage logs (R2 §2.2).
- Anthropic and DeepSeek turns recover 99.7% of the previous prefix, so those routes can show a retrieval effect today (R1 §7, R1 §8 item 6).

## Global constraints

- Leverframe sends no test, probe or keep-warm request to a provider at runtime. Measurement reads logs of ordinary interactive work and local fixtures.
- `src/neutral-client-request.ts`, every cache file and their call sites stay unchanged. A retried request stays byte-identical. This plan edits no gateway file. That includes `src/tool-search.ts`, `src/sdk-request-translation.ts` and every `src/openai-chatgpt-plan-*.ts` file.
- Retrieval stays opt-in, local and read-only, with no model calls, no embeddings, no remote index and no source cache on disk.
- No agent runs Claude headless. Every full test run sets `LEVERFRAME_SKIP_LIVE_PROVIDER_SMOKE=1`, because the live smoke suite can start after a local install (`docs/TESTING.md`).
- Tests set temporary `HOME` and `LEVERFRAME_HOME` before imports and assert that fixture writes stay inside them (`CALIBER_LEARNINGS.md`).
- Opus does the backend coding, Opus or Sonnet does QA, adw-test-writer writes the tests, and DeepSeek does research only if a phase names a research step. No agent runs on Astra, Sol, Luna or Terra.
- Commits need user authorization. Use one atomic commit per task, no version bump and no push.

## Cache contract for retrieval, per route

| Route | Tool definitions | Retrieved content | Evidence |
| --- | --- | --- | --- |
| Anthropic Messages (passthrough) | Present in `tools` from request one and byte-stable. Deferred loading is also safe here because a discovered tool arrives as a `tool_reference` block. | `tool_result` at the end of the conversation. The moving message breakpoint writes it once. | R1 §3, R1 §5 |
| OpenCode Go DeepSeek (translated) | Must be in `tools` from request one. `resolveUpstreamTools` in `src/tool-search.ts` adds a deferred tool to the upstream `tools` array only after a reference, and `tests/retrieval-prefix.test.ts` asserts that growth. A grown tool block changes every later prefix unit [inferred from the unit rule]. | Tool message after the last model output. | R1 §4, R1 §5 |
| ChatGPT plan through the Codex backend | In the `claude_code` namespace from request one. Any other late tool needs append-only `additional_tools`, which is on by default since November 19, 2026 (`LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS=0` turns it off). | `function_call_output` at the end. Never in `instructions` and never in the first developer message. | R1 §2.1, R1 §5, R1 §7 (27 of 32 tool-list changes read zero) |

These rules hold for every route and every arm.

1. Each arm has one fixed definition set with fixed names, descriptions, schemas and order. No workspace name, timestamp or digest appears in a definition (R2 §5.1, R1 §5 rule 4).
2. A server process serves one arm for its whole life. A new arm or a changed description is a deliberate prefix reset and starts only with a new session (R2 §6 item 3).
3. Retrieved text appears only in tool results. Nothing goes into system or developer instructions (R1 §8 item 4).
4. The server caps results when it first sends them. Search stays at or below 1,536 bytes and a read at or below 2,048 source bytes (R2 §5.1, R1 §2.1 "shorten long tool outputs before they are sent for the first time").
5. The same arguments on the same file revisions return identical bytes. Results carry no scores or timestamps (R1 §5 rules 2 and 3).
6. No phase rewrites or shortens an earlier tool result. Pilot sessions run with Preserve prefix in both arms (LR step 2, R3 §11 item 5).

## Arms

| Arm | Change | Definition set | Phase |
| --- | --- | --- | --- |
| Baseline | No retrieval registration | none | 5 |
| A | Full-coverage candidate index, same tool contract as today | v1 | 2, 3, 5 |
| B | Definition-first rows with kind, symbol, snippet and short revision | v2 | 6 |
| C | Winner of A or B plus a `repo_map` tool with frozen output | v3 | 7 |
| D | GitNexus locator behind a freshness check, rows shaped as in B | v2 | 8 |

## Execution setup

- [ ] Create a separate worktree and branch from `main` for Phases 1 to 4. Do not work in the dirty tree of `fix/chatgpt-codex-backend`. That work does not touch the retrieval files.
- [ ] Run `pnpm install && pnpm build` in the worktree.
- [ ] Run `node .gitnexus/run.cjs status`. Git ignores the index, so a new worktree has none. Build it with `node .gitnexus/run.cjs analyze --index-only`, or bootstrap as `CLAUDE.md` describes.
- [ ] Before editing an existing symbol, run `node .gitnexus/run.cjs impact "<symbol>" --direction upstream --repo .`. Report callers and risk. Stop and report on HIGH or CRITICAL. Treat `UNKNOWN` as unresolved and check with a text search.
- [ ] Before each authorized commit, run `caliber refresh`, then `node .gitnexus/run.cjs detect-changes --scope all --repo .`. A `partial` or `truncated` result is not a clean check.
- [ ] In each phase, adw-test-writer writes the listed tests and shows them failing, Opus implements, and QA runs the verification commands and reports results with command output.

## Phase 0. ChatGPT plan cache gate

**Goal.** Prove that the rebuilt Codex backend route reads cache again before any retrieval measurement on that route. This phase blocks only ChatGPT plan measurement. Phases 1 to 4 and the DeepSeek and Anthropic measurements do not wait for it.

**Files.** This phase edits none. Inputs are the `leverframe.log` files of ordinary sessions and `scripts/cache-session-report.mjs`.

- [ ] Confirm that the rebuild owner merged the branch and installed it with `pnpm pack` and `npm install -g <tgz>`, and that the measured sessions started after the install. Running proxies keep old code (`CLAUDE.md`).
- [ ] Run the local checks with `pnpm build && pnpm exec vitest run tests/chatgpt-plan-session-affinity.test.ts tests/openai-chatgpt-plan-transport.test.ts tests/openai-chatgpt-plan-append-only-tools.test.ts tests/openai-chatgpt-plan-prefix-diagnostics.test.ts tests/retrieval-prefix.test.ts tests/account-pool-transient-auth-retry.test.ts`.
- [ ] Collect logs from the user's ordinary Astra work. Nobody starts a session for the gate and no agent in this plan runs on a ChatGPT model.
- [ ] Run `node scripts/cache-session-report.mjs --input <log> [--input <log>] --since <UTC> --until <UTC>`. For all `gpt-6.2-astra` groups, compute `tokens.cached.total` divided by `tokens.input.total`. If `missingReadCount` is above zero, compute the ratio only over requests that report both counters.
- [ ] Record per group the effort, the tool mode, `zeroReadStablePrefix`, and `zeroReadChangedPrefix` by section. Confirm `unclassifiedLines` is zero, so the report still parses the rebuilt diagnostics.

**Gate condition.** The read share is above 90% of Astra input tokens (user rule). The proposed sample rule is at least 500 completed requests from at least 3 Claude sessions, with at least one session that used subagents and one that discovered a deferred tool, and no session of 50 or more requests below 80% [inferred, needs user confirmation]. The historical reference is 96 to 98% per day (BC). The reference for a healthy route is 1 to 2% zero-read turns (R1 §7).

**If the gate fails.** Hand the report back to the rebuild owner with the first changed section counts. Do not run or evaluate any ChatGPT plan retrieval arm. R3 §8 item 5 explains why the November 19 numbers must not seed targets.

**Tests needed.** None new in this plan. The rebuild owns its tests.

**Completion condition.** QA has written a gate record with the window, request count, session count, read share per effort group and the verdict.

## Phase 1. Offline localization benchmark

**Goal.** Measure search quality, result size and latency locally with no model calls, starting with the current tool so the scan-cap defect has a number (R2 §6 item 6, R2 §7 on unknown latency).

**Files.** Create `src/retrieval/localization-benchmark.ts` and `tests/retrieval-localization-benchmark.test.ts`. Modify `src/retrieval-command.ts` (subcommand `benchmark --workspace <git-root>`).

- [ ] Run impact analysis for `runRetrievalCommand`.
- [ ] Build query set S for definition lookup. For each exported TypeScript declaration in eligible tracked files, query the name. Ground truth is the defining file and line [inferred design].
- [ ] Build query set M for commit localization. For the latest 300 non-merge commits, take code-like identifiers from the subject. Ground truth is the set of touched files that still exist at HEAD. Count commits without a usable query separately. This follows R2 §6 item 6 and uses HEAD as an approximation of the parent tree [inferred].
- [ ] Report these values per arm (Def@1 and Def@5 on S, file Acc@1 and Acc@5 on M, share of results with `truncated` true, result bytes as mean, p95 and max, search latency as median and p95, index build time and indexed file count).
- [ ] Accept the search function as a parameter so the same code scores every arm.
- [ ] Print one JSON report with aggregates only. It carries no source text and no queries.
- [ ] Run it on this repo with the current retriever and record the report.

**Tests needed (adw-test-writer).** The tests cover scoring on a small Git fixture with known definitions and commits, a fixture where a definition sits after the 256th path and the current retriever misses it, deterministic output for the same repository state, and no network and no writes outside the temporary home.

**Verification.** `pnpm build && pnpm exec vitest run tests/retrieval-localization-benchmark.test.ts tests/retrieval-command.test.ts`.

**Completion condition.** The baseline report for the current tool exists and shows how many set S definitions the 256-path cap hides.

## Phase 2. Arm A, full-coverage candidate index

**Goal.** Remove the alphabetical scan cap with an in-memory index while the tool definitions and row shape stay byte-identical (R2 §6 item 1). This is the smallest change with a measurable benefit.

**Files.** Create `src/retrieval/workspace-index.ts` and `tests/workspace-index.test.ts`. Modify `src/retrieval/workspace-retriever.ts`, `src/retrieval/workspace-files.ts`, `tests/workspace-retriever.test.ts` and `docs/local-retrieval.md`.

**Design**

- The index maps each identifier token to the set of files that contain it. A token is a maximal run of `[A-Za-z0-9_$]`. This equals the whole-word rule of the current search regex, so a fresh index has no false negatives.
- The index is only a candidate filter. Rows still come from live bytes read through `inspectListedFile`, with the SHA-256 of those bytes. A stale index entry therefore cannot return a wrong line range, which R2 §5.2 names as the worst failure.
- On each search, list tracked paths, compare a stat fingerprint per file (device, inode, size, mtime), and tokenize again only changed files. Tokenize again any file whose mtime lies within 2 seconds of its last tokenization, to cover same-size edits [inferred, mirrors Git's racy-clean rule].
- Start the first build right after the transport connects without awaiting it. The first search awaits the same promise. Connect stays fast, which matters because always-loaded servers block startup for up to 5 seconds (CC).
- The index lives in memory only. It holds tokens, not source, and the process drops it at shutdown (spec constraint, R2 §6 item 1).
- Bound the index with a constant for indexed paths. Past the bound, search sets `truncated` true [inferred bound, report the real size in the benchmark].
- Ordering stays as in the spec, with file matches first, then identifier rows by path and line, at most five rows.

**Steps**

- [ ] Run impact analysis for `searchWorkspace`, `createWorkspaceRetriever`, `openWorkspace` and `readFileBytes`.
- [ ] Harden eligibility before the scan widens (R2 §5.3, R2 §6 item 7). Extend `PRIVATE_FILE` with `id_ecdsa`, `*.keystore`, `*.jks`, `*.tfstate`, `*.tfvars`, `*.kdbx` and service account JSON names, and reject files that contain a private key header line.
- [ ] Add the stat fingerprint to `WorkspaceFiles` and implement the index.
- [ ] Replace the `MAX_PATHS` slice in `searchWorkspace` with index candidates. Keep `TOOL_VERSION`, the descriptions and the schemas unchanged.
- [ ] Update the limits text in `docs/local-retrieval.md`.
- [ ] Run the Phase 1 benchmark again and record Arm A next to the baseline.

**Tests needed (adw-test-writer).**

- Search finds an identifier that occurs only in a file sorted after the 256th eligible path, with `truncated` false when at most five rows match.
- A missing identifier across 257 files returns no rows with `truncated` false. This replaces the current scan-limit expectation in `tests/workspace-retriever.test.ts`.
- Indexed search equals a brute-force scan for a seeded random corpus and query set.
- After a dirty edit, a newly tracked file, a removed file and a rename, results match live bytes and carry the live SHA-256.
- Search still finds a same-size edit made right after indexing.
- The same query twice returns byte-identical JSON.
- Each new private filename and a tracked file with a private key header stay out of search and read.
- The path bound sets `truncated` true.

**Verification.** `pnpm build && pnpm exec vitest run tests/workspace-index.test.ts tests/workspace-retriever.test.ts tests/retrieval-command.test.ts tests/retrieval-prefix.test.ts`, then the benchmark on this repo.

**Completion condition.** Arm A finds every set S definition that the cap hid in Phase 1, `tools/list` output matches the output from before the phase, and the benchmark reports build time and search latency.

## Phase 3. Tool surface cache alignment

**Goal.** Make the retrieval definitions present from request one on every route, pin them with a golden test, and enforce byte caps.

**Files.** Create `tests/retrieval-tool-contract.test.ts` and `tests/retrieval-predeclared-tools.test.ts`. Modify `src/retrieval/stdio-server.ts`, `src/retrieval/workspace-retriever.ts` (search byte cap) and `docs/local-retrieval.md`.

**Design**

- Set `_meta` `anthropic/alwaysLoad: true` on both tools. Claude Code 2.1.325 reads this key from server tool listings and treats it like `defer_loading: false` (CC). The public docs page names the `alwaysLoad` server field, but the planner could not fetch the tool search section, so the behavior needs one interactive confirmation.
- The reason is that on DeepSeek a deferred tool grows the upstream `tools` array at first use (cache contract table). Always-loading also removes the tool search turn before first use, and every extra turn re-reads the whole prefix (R2 §3.4) [inferred benefit].
- If the tool-level key has no effect, register with the server field through `claude mcp add-json` and `"alwaysLoad": true`.
- Cap the serialized search result at 1,536 bytes by dropping rows from the end and setting `truncated` true (R2 §5.1).

**Steps**

- [ ] Run impact analysis for `serveRetrieval` and `searchWorkspace`.
- [ ] Add the `_meta` key and the search byte cap.
- [ ] QA reads one new interactive session transcript locally and confirms that the first API request lists both retrieval tools. R1 §3 used the same transcript records.
- [ ] After the Phase 0 rebuild merges, add the ChatGPT plan case to `tests/retrieval-predeclared-tools.test.ts` with the rebuilt route fixtures.
- [ ] Document the registration, the always-load behavior and the removal step in `docs/local-retrieval.md`.

**Tests needed (adw-test-writer).**

- A golden `tools/list` test pins exact names, order, descriptions, input schemas, annotations and `_meta`, identical across two workspaces with different names and across two server processes.
- Search output stays at or below 1,536 bytes for deep paths and sets `truncated` when the cap drops rows. Read output stays at or below 2,048 source bytes.
- On the compatible route with non-deferred retrieval tools, three requests (initial, after search, after read) keep the `tools` array byte-identical, `messages` is a strict prefix extension, and the fixture marker appears only in the tool message.
- On the ChatGPT plan route after the rebuild, the namespace tool list is byte-identical across the three requests, no `additional_tools` item appears, and `prompt_cache_key` and `session-id` do not change.
- A session without registration carries no retrieval tool name. An existing test covers this and must stay green.

**Verification.** `pnpm build && pnpm exec vitest run tests/retrieval-tool-contract.test.ts tests/retrieval-predeclared-tools.test.ts tests/retrieval-prefix.test.ts tests/retrieval-command.test.ts tests/account-pool-transient-auth-retry.test.ts`.

**Completion condition.** The golden test pins definition set v1, both route fixtures show a stable tool block, and QA has recorded the interactive transcript check.

## Phase 4. Usage importer and evaluator extensions

**Goal.** Build pair files from local logs instead of by hand, and report what the literature says changes the answer (R2 §6 item 6).

**Files.** Create `src/retrieval/usage-import.ts` and `tests/retrieval-usage-import.test.ts`. Modify `src/retrieval-command.ts` (subcommand `import --input <manifest.json>`), `src/retrieval/evaluation.ts`, `tests/retrieval-evaluation.test.ts` and `docs/local-retrieval.md`.

**Design**

- The operator writes a manifest with task id, revision, fixture, arm, resolved flag, attempts, UTC windows and log paths. The importer prints the pair JSON that `evaluate` accepts.
- Usage comes from three writers. Anthropic passthrough writes `response_usage` events (`src/http-proxy/mitm.ts`), OpenCode Go writes `upstream_usage` events with `openCodeGoAllowanceUsd` (`src/proxy-sdk-handler.ts`), and ChatGPT plan writes `[leverframe openai cache]` lines (`src/openai-chatgpt-plan-cache-diagnostics.ts`). Keep one final usage event per request, because usage events are cumulative.
- Tool calls and repeat reads come from the Claude Code session transcript of the same window. R1 §7 joined the same two sources.
- Missing counters stay null. Output carries no session id, path, query or prompt text.
- Evaluator additions are report-only. The report adds a cost model at cache read prices of 0.025, 0.05, 0.1 and 1 times fresh input from the same counters (R2 §3.1 item 5), and tool calls and repeat reads per resolved task. The pass rule does not change in this phase.

**Steps**

- [ ] Run impact analysis for `runRetrievalCommand`, `evaluateRetrieval` and `summarizeArm`.
- [ ] Inventory the exact fields of the three usage writers and capture redacted fixture lines.
- [ ] Implement the importer for Anthropic passthrough and OpenCode Go first. Add ChatGPT plan lines after Phase 0 passes.
- [ ] Add the sensitivity block to the report.
- [ ] QA simulates the bootstrap with synthetic pairs to estimate how often the minus 5 point resolution bound passes at 30 pairs, and reports the result to the user (R2 §2.3 item 7). This step commits no code.

**Tests needed (adw-test-writer).** The tests cover the final event per request with no double counting, a missing counter that yields null, an inclusive input total minus reads and writes that gives fresh input once (LR step 4), Go allowance summed once per request, window filtering, output free of identifiers and text, importer output that `evaluateRetrieval` accepts, sensitivity values equal to hand-computed ones, and the existing bootstrap reproduction test still green.

**Verification.** `pnpm build && pnpm exec vitest run tests/retrieval-usage-import.test.ts tests/retrieval-evaluation.test.ts tests/retrieval-command.test.ts`.

**Completion condition.** A manifest of two fixture sessions produces a valid pair file with no manual token entry.

## Phase 5. Arm A measurement

**Goal.** Learn whether the model uses the tools, then whether Arm A lowers spend per resolved task. Start on routes with healthy caching (R1 §8 item 6, R3 §11 item 1).

**Files.** `docs/local-retrieval.md` (results section). No source change.

- [ ] Run the adoption check on ordinary work. Register retrieval in this repo and work as usual on OpenCode Go DeepSeek and on Anthropic for at least 10 sessions. From transcripts, count per session the retrieval calls, the reads that follow a search, the Grep, Glob and Read calls, and stale or unavailable results. R3 §9 item 7 lists adoption as a question nobody measured.
- [ ] Proceed only if the model called `search_locations` in at least half of the sessions that also used Grep or Glob [inferred threshold]. If it did not, stop. A tool the model ignores only adds prefix tokens.
- [ ] Run the route health check. In the same sessions the cache read share stays within 2 points of that route's sessions without retrieval [inferred threshold]. R1 §7 measured 97.9% for both routes. Investigate any drop before reading cost numbers.
- [ ] Run the paired pilot on OpenCode Go DeepSeek first, because it reports a per-request allowance figure (LR step 5). Follow the LR section "Run a paired pilot" with fixed tasks and revisions, Preserve prefix in both arms, separate sessions, alternating order, and a `cacheIsolation` value that matches what you can actually rule out. R2 §3.1 item 4 shows why isolation matters.
- [ ] Repeat on Anthropic with modeled cost. Remember that subagents use a 5 minute lifetime there (R1 §8 item 7).
- [ ] Run the pilot on ChatGPT plan only after Phase 0 passed, with the same tool mode in both arms.
- [ ] The user runs the sessions interactively. Agents only read logs and run `leverframe retrieval import` and `leverframe retrieval evaluate`.

**Tests needed.** None new.

**Verification.** `leverframe retrieval import --input <manifest.json>` then `leverframe retrieval evaluate --input <pairs.json>` per route.

**Completion condition.** Each route has an adoption record and an evaluator report with outcome `pilot-pass`, `pilot-fail` or `inconclusive`, plus the sensitivity block.

## Phase 6. Arm B, definition-first rows with snippets

**Goal.** Test whether self-sufficient rows remove follow-up reads (R2 §6 item 2). Extra commands are what raised cost in the literature (R2 §3.1 items 2 and 3).

**Files.** Create `src/retrieval/definition-ranking.ts` and `tests/retrieval-definition-ranking.test.ts`. Modify `src/retrieval/workspace-retriever.ts`, `src/retrieval/stdio-server.ts`, `src/retrieval-command.ts` (`serve --workspace <root> --arm ranked`) and `tests/retrieval-tool-contract.test.ts`.

**Design**

- Rows gain `kind` (definition, path or usage), an optional `symbol`, a single-line `snippet` clipped to 120 characters, and a 16 hex character revision in place of the 64 character digest. The model has to echo the digest on every read, so a shorter one saves output tokens [inferred]. The revision is a freshness check only.
- Rank definitions first, then exact path or basename, then usages. Ties sort by path and line. The output carries no scores.
- Classify definitions with declaration keyword patterns and no parser [inferred]. Parser dependencies stay out (see Out of scope).
- A definition row carries the enclosing range from a bounded brace or indent scan, so one read can cover the symbol.
- Definition set v2 has its own fixed descriptions and its own golden test. The search description must change because rows now carry source text.
- Keep the 1,536 byte search cap. Choose the read line cap from the measured share of definitions that fit one read, and keep 2,048 bytes unless the data argues otherwise. R3 §4.2 item 4 found about 1.2K tokens of candidate functions cost-neutral.

**Steps**

- [ ] Run impact analysis for `searchWorkspace`, `createWorkspaceRetriever`, `serveRetrieval` and `runRetrievalCommand`.
- [ ] Implement the classifier, snippet clipping and ranking behind the arm option.
- [ ] Run the benchmark for Arm B and record Def@1, Def@5, result bytes and one-read coverage next to Arm A.
- [ ] Continue to an interactive comparison of B against A only if Def@1 improves and result bytes stay under the cap. Use the Phase 5 procedure with a new session per arm.

**Tests needed (adw-test-writer).** The tests cover definitions ranking above usages for TypeScript, Python, Go and Rust fixtures, comment and string mentions ranking as usages, snippets that stay valid UTF-8 within 120 characters, output under the cap with `truncated` set, byte-identical output for the same state, a stale short revision that returns `stale`, golden definitions for v2, and unchanged v1 output when the arm option is absent.

**Verification.** `pnpm build && pnpm exec vitest run tests/retrieval-definition-ranking.test.ts tests/retrieval-tool-contract.test.ts tests/workspace-retriever.test.ts`, then the benchmark.

**Completion condition.** The offline comparison of A and B exists, and the user has decided whether B earns an interactive pilot.

## Phase 7. Arm C, static repo map as a tool result

**Goal.** Test one frozen overview of about 1,000 tokens against the tool-only arm (R2 §6 item 4, Aider default in R2 §3.2). R2 §3.4 gives the break-even, where the map must remove about one exploration turn per task.

**Files.** Create `src/retrieval/repo-map.ts` and `tests/retrieval-repo-map.test.ts`. Modify `src/retrieval/stdio-server.ts`, `src/retrieval-command.ts` and `tests/retrieval-tool-contract.test.ts`.

**Design**

- A third read-only tool `repo_map` returns the map as a tool result. The map never enters system or developer instructions, which R1 §8 item 4 and the planning rules forbid. This plan rejects the MCP `instructions` field for the same reason.
- Build the map once per server process from tracked paths and top-level definitions, ordered deterministically, and freeze it in memory. Repeat calls return identical bytes even after edits (R2 §6 item 4).
- The hard cap is 4,096 bytes [inferred from the 1k token budget].
- Rank files by how many other files reference their exported identifiers, taken from the Phase 2 index [inferred simplification of Aider's graph ranking].

**Steps**

- [ ] Run impact analysis for `serveRetrieval` and `runRetrievalCommand`.
- [ ] Implement the map and the arm option, with definition set v3.
- [ ] Check offline the map bytes, determinism, and the share of set M commits whose touched file appears in the map.
- [ ] Run an interactive comparison against the winner of A and B only if the user accepts the offline result.

**Tests needed (adw-test-writer).** The tests cover a byte-identical map across two calls and across an edit inside one process, the cap with a truncation flag, no ineligible or private path in the map, and golden definitions for v3.

**Verification.** `pnpm build && pnpm exec vitest run tests/retrieval-repo-map.test.ts tests/retrieval-tool-contract.test.ts`.

**Completion condition.** The offline record exists and the user has decided on a pilot.

## Phase 8. Arm D, GitNexus locator behind a freshness check

**Goal.** Find out whether an existing GitNexus index locates symbols better than the lexical arms, before any runtime coupling (R2 §4.3, R2 §6 item 5).

**Files.** The offline step modifies `src/retrieval/localization-benchmark.ts` and its test. The runtime step, only if approved, creates `src/retrieval/gitnexus-locator.ts` and `tests/retrieval-gitnexus-locator.test.ts`.

- [ ] Start offline. Add a benchmark adapter that calls the local GitNexus CLI with a fixed argument array and reads only name, kind, path and line range. Run it only when `.gitnexus/meta.json` exists and `lastCommit` equals HEAD. Record Def@1, Acc@5, bytes and latency next to arms A and B. R2 §4.2 measured 2 to 5 seconds per CLI call, so latency is part of the verdict.
- [ ] Build the runtime adapter only if the user accepts the offline margin.
- [ ] At runtime, use a GitNexus row only when the index commit equals HEAD and the SHA-256 for that file in `fileHashes` equals the live bytes. On any mismatch, fall back to the lexical locator for that query.
- [ ] Source bytes always come from Leverframe's own reader and eligibility filter. No GitNexus text reaches the model. R2 §7 leaves open whether GitNexus retains credential-named files.
- [ ] The arm is off by default and absent unless the operator passes the arm option. Leverframe never creates or refreshes the index.

**Tests needed (adw-test-writer).** The tests cover fallback on a missing index, on a commit mismatch and on a file hash mismatch, no row for an ineligible path even when the index lists it, the subprocess timeout and output byte cap, and no shell interpolation of the query.

**Verification.** `pnpm build && pnpm exec vitest run tests/retrieval-localization-benchmark.test.ts tests/retrieval-gitnexus-locator.test.ts`.

**Completion condition.** The offline comparison exists and the user has written down a go or no-go decision.

## Phase 9. Decision record and documentation

- [ ] Update `docs/local-retrieval.md` with the arms, limits, registration, results and the pilot procedure through the importer.
- [ ] Correct the paper analogy. The 4.0% exact-reference pilot is a context removal result, not a retrieval result, and the costly arm pushed about 14K tokens of dense retrieval into the prompt (R3 §4.2 items 1 and 2). Add the findings the docs omit (R3 §4.2 item 4).
- [ ] Update the retrieval section of `docs/backend-caching.md` after the rebuild merges, to avoid conflicts with its uncommitted edits.
- [ ] Add a `docs/TESTING.md` row for `src/retrieval/`.
- [ ] Run `pnpm build && pnpm typecheck && pnpm lint && LEVERFRAME_SKIP_LIVE_PROVIDER_SMOKE=1 pnpm test && pnpm check:package`.
- [ ] Record which arm, route and workload earned any default. Retrieval stays opt-in unless the user decides otherwise.

**Completion condition.** The docs match the shipped behavior and the full check passes.

## Out of scope

- Embeddings and any vector index. No source shows them lowering billed tokens per resolved task under prefix caching, the GitNexus index here has none, and the sources document index drift and upload risk (R2 §3.1 item 7, R2 §3.3). Revisit only if an offline benchmark shows lexical and symbol arms failing on real queries.
- Parser dependencies such as tree-sitter or the TypeScript compiler, and any index on disk.
- Semantic answer caches, KV state reuse, and changes to duplicate tool-result reduction or history rewriting (R3 §7, R3 §11 item 5).
- A workspace packet inside instructions or the first message (R1 §8 item 4).
- The Codex backend rebuild itself, WebSocket continuation, prewarm or keep-warm requests.
- A multi-root server (R2 §6 item 8) and evidence store integration (R3 §10).

## Review focus

- No definition byte changes inside a session, and no arm switches without a new session.
- The index never decides freshness. Live bytes do.
- The DeepSeek fixture proves a stable `tools` array with pre-declared tools.
- Nobody reads a ChatGPT plan number before Phase 0 passes.
- Failed attempts and missing counters cannot make an arm look cheaper.

## Open questions for the user

1. For the Phase 0 sample rule, are 500 requests over 3 sessions and the 80% per-session floor acceptable next to the 90% rule?
2. Does the rebuild make append-only tools the default? If not, late tools from other MCP servers stay a miss source on ChatGPT plan and both pilot arms must set the flag.
3. Do you accept always-loaded retrieval definitions in registered workspaces?
4. Will you run 30 or more interactive pairs per route, or do you prefer an observational comparison on ordinary work?
5. Should the gate stay at 30 pairs or change after the power simulation?
6. Should the content scan stop at private key headers, or also cover token prefixes at the price of hiding some fixtures?
7. What offline margin justifies the GitNexus dependency?
8. Phase 0 traffic comes from your own Astra work while no agent runs on a ChatGPT model. Confirm.
