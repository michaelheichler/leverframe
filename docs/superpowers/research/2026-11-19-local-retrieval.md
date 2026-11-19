# Local code retrieval for coding agents (research for the Leverframe retrieval plan)

Dated 2026-11-19. Read-only research. I did not edit, stage or build anything in the repo. I sent no provider request. I ran only read-only GitNexus CLI commands (status, query, context, augment, doctor, help).

Labels used below. VERIFIED means I read the primary source or ran the command myself, and I name the source. INFERRED means my own reasoning or arithmetic from verified facts. VENDOR CLAIM means a number the vendor reports about its own product that I could not reproduce or trace to a method.

## 1. Short answer

1. The current retrieval tool is a safe, small, exact-match locator. It has no index, so every search re-reads files, and it only scans the first 256 paths in alphabetical order. In this repo that skips most of src and all of tests (section 2.3).
2. The evidence in the literature says bulk retrieved context raises cost under prefix caching, and extra tool turns raise cost too. What lowers tokens per resolved task is fewer turns, fewer repeated reads, and small stable additions to the prefix. Section 3 has the sources.
3. GitNexus is a good symbol and call-graph locator for this repo, and it already stores a sha256 per file. It is not a drop-in for the retrieval tool. Its default query output targets impact analysis, and the index here is on commit 9f8d096 of main while the working tree is on another branch with uncommitted edits. Use it as an optional backend behind a thin adapter, not as a hard dependency (section 4).
4. The most valuable next steps are in section 6. In short. Fix the scan cap with an in-memory lexical index, return definition-first rows with a short snippet so the follow-up read is often unnecessary, keep tool definitions byte-stable, and extend the evaluation with repeated runs, several cache price ratios, and an offline localization benchmark that needs no model calls.

## 2. What exists today (VERIFIED by reading every file listed)

Files read in full. Src/retrieval/evaluation.ts (178 lines), stdio-server.ts (50), workspace-files.ts (88), workspace-retriever.ts (107), src/retrieval-command.ts (42), docs/local-retrieval.md (71), the design spec (36), the plan (192), docs/CONTEXT-SELECTION.md (19), docs/context-evidence.md (25). I also read the retrieval section of docs/backend-caching.md and the wiring in src/cli.ts and src/cli-help.ts.

### 2.1 Behavior

- Entry point. `leverframe retrieval serve --workspace <git-root>` starts a stdio MCP server named leverframe-retrieval with exactly two read-only tools. The user registers it with `claude mcp add --transport stdio --scope local`. It is off by default and per workspace.
- `search_locations(query)`: query is 1 to 256 bytes. It matches (a) a repository-relative path or a basename exactly, and (b) if the query looks like a single identifier, any line containing that identifier as a whole word, case-sensitive. It returns up to 5 rows of {path, startLine, endLine, sha256} plus a truncated flag. A file match is reported as line 1. An identifier hit is a one-line range. It returns no source text.
- `read_source_range(location)`: the model must send back a row from search. The server rechecks the file is tracked, re-reads the bytes, compares sha256 (stale if changed), and returns at most 20 lines and 2,048 bytes of source, with a truncated flag. A last-64 exact-read cache with a 5-minute window saves extraction work only. It does not touch provider caching.
- File source of truth. `git ls-files --cached -z` plus live working-tree bytes. The workspace root must equal the Git top level. Git runs with GIT_* variables removed, optional locks off and core.fsmonitor disabled.
- Eligibility. Skips any path with a dot-prefixed segment, backslash, colon or control character. Skips extensions pem, key, p12, pfx and names credentials.json, secrets.json, id_rsa, id_ed25519. Rejects symlink components (lstat per directory, O_NOFOLLOW, device and inode match, realpath equality), non-regular files, files over 64 KiB, NUL bytes and invalid UTF-8.
- Evaluator. `leverframe retrieval evaluate --input file.json` is offline only. It validates paired runs with zod and prints one JSON report.

### 2.2 Evaluation gate (src/retrieval/evaluation.ts)

- Input. One provider, route, model and effort, a cacheIsolation flag (verified or unknown), a metric (actual-usd, allowance with a unit, or modeled-usd with explicit per-million rates), and pairs of baseline versus retrieval arms keyed by taskId, revision and fixture. Each arm has resolved, attempts, fresh input, cache read, cache write, output, tool calls, repeat reads, first-text ms and observed spend. Any null counter makes the total unknown.
- Metric. Total spend including failed attempts divided by the number of resolved tasks, per arm.
- Pilot pass needs all of. At least 30 pairs, cacheIsolation verified, retrieval spend per resolution at most 0.9 of baseline, a one-sided 95% paired bootstrap upper bound on the relative spend change below zero, and a one-sided 95% lower bound on the resolution-rate change of at least minus 5 percentage points. Bootstrap uses 2,000 resamples and a fixed xorshift seed (20261119). Missing data, fewer than 30 pairs, unverified isolation or zero resolutions give inconclusive. Otherwise pilot-fail.
- The report shows tool calls, repeat reads, fresh input and first-text latency, but they do not gate.
- There is no automated collector. A person has to build the pair JSON by hand from usage logs. I found no importer in src (rg over src outside src/retrieval shows only the CLI wiring).
- Tests exist. Tests/workspace-retriever.test.ts, retrieval-command.test.ts, retrieval-evaluation.test.ts, retrieval-prefix.test.ts.

### 2.3 Limits I found (INFERRED from the code, with the counts VERIFIED by running git ls-files)

1. Scan cap is alphabetical, not ranked. `candidates.slice(0, MAX_PATHS)` takes the first 256 eligible paths from a sorted list. This repo has 954 eligible tracked paths. Path 256 is src/patch-transforms-main-routing.ts. Everything after it is never scanned for identifiers, including the rest of src and all 521 files under tests. The tool sets truncated true, but the model cannot page, so it falls back to Grep. An identifier match in a late file is invisible.
2. Exact and single-word only. A natural-language query, a multi-word query, a substring, a camelCase part or a different case finds nothing. There is no ranking of definitions over usages, so the 5 rows may be five usages in comments.
3. Two calls per fact. Search returns no text, so the model must call read_source_range for every row it wants. The research in section 3 says extra commands are what raise cost.
4. A 20-line, 2,048-byte read ceiling is far below what the built-in Read tool returns. Large functions need several reads.
5. No index. Each search re-lists and re-reads up to 256 files of up to 64 KiB each, so up to about 16 MB per call and one realpath per file. I did not run the server, so latency is not measured.
6. Eligibility gaps. No pattern for other secret names such as id_ecdsa, *.keystore, *.jks, *.tfstate, *.tfvars, service-account JSON, *.kdbx. The tool skips dot-prefixed paths, which covers .env and .netrc. It does not scan secrets embedded inside normal source files and would return them to the model on read.
7. The doc claims the gate is a pilot only. With 30 pairs, one lost task is a 3.3 point drop, and a bootstrap lower bound of minus 5 points leaves almost no room. I did not simulate it, so treat this as a hypothesis to test, the non-inferiority arm of the gate is probably underpowered at N=30, and a single run per arm is noisy (section 3, item 8).
8. Claude Code and the model each get a new tool pair. The tool definitions add tokens to the cached prefix once, then stay stable (section 5).

## 3. State of the art (primary sources)

### 3.1 What measurably reduces tokens per resolved task

1. Input dominates cost, and cache reads are the largest token class. VERIFIED: "How Do AI Agents Spend Your Money?" (arXiv 2604.22750v3, https://arxiv.org/html/2604.22750v3) analyzed eight frontier models on SWE-bench Verified. Input tokens, not output tokens, drive cost even with caching on. Cache reads are the largest category in every phase. Higher cost does not reliably mean higher accuracy. High-cost runs show many repeated file views, and about 50% of file actions for higher-cost models are repeats. Explore is 30.37% of rounds. The abstract says same-task runs can differ by up to 30 times in total tokens.
2. Bulk retrieved context raised cost under prefix caching. VERIFIED: "Context Has a Price" (arXiv 2611.22238, submitted 17 Nov 2026, https://arxiv.org/abs/2611.22238, HTML v1). Over more than 20,000 runs of open models on SWE-bench Verified, SWE-bench and Loc-Bench, a retrieved-code evidence package (dense code search plus a code-graph retriever, up to 1,000 lines or about 14K tokens, placed in the first user prompt) cut read and search commands by 18 to 34% but raised cost by 33 to 42% at a 0.1 cache price, with no measurable resolution gain. Main model Qwen3.6-27B on vLLM with prefix caching. The same paper. Section 8 says location pointers are less costly than keeping large evidence packages in the prompt.
3. Exact repeated-block references were not a win either. VERIFIED (Appendix H). Fixed-action replay predicted a 4.47% saving, but live runs on 115 tasks cost 4.0% more at c=0.1 (4.4% at c=1), mean commands rose from 92.1 to 98.1, and resolution was 93/115 versus 92/115. The authors say this is a descriptive pilot and give no causal explanation for the extra commands. Note the paper tested evidence references, not a location-first search tool. In the price-aware digest pilot of the same appendix no run used recall, and the paper says that study does not establish the benefit of retrieval itself. The Leverframe spec cites the 4.0% figure correctly.
4. Concurrent arms share prefix caches. VERIFIED (same paper, Section 2 and Appendix A), running conditions side by side on one server shifted the evidence package premium from +8% to +36% once removed, and +29% when run alone. This supports the existing cacheIsolation flag.
5. Cache price changes the sign of the answer. VERIFIED. The same paper found removing old observations saves 19 to 36% without a cache discount but costs 38 to 116% more at a tenth-price cache. Anthropic prices (VERIFIED, https://platform.claude.com/docs/en/build-with-claude/prompt-caching). Cache read 0.1x of base input, 0.05x for Opus 5.5 and Sonnet 5.5, 0.025x for Fable 5.1 and 5.2, 5-minute write 1.25x, 1-hour write 2x. OpenAI (VERIFIED, https://developers.openai.com/api/docs/guides/prompt-caching). The whole rendered prefix must match, tool definitions are part of it, and minimum cacheable length is 1,024 tokens for GPT-5.6 and later.
6. On-demand retrieval with small identifiers beats preloading, with a hybrid for stable material. VERIFIED. Anthropic, "Effective context engineering for AI agents" (https://www.anthropic.com/research/effective-context-engineering-for-ai-agents). Agents keep lightweight identifiers such as file paths and load data at runtime. Claude Code drops CLAUDE.md into context up front and uses glob and grep on demand, "effectively bypassing the issues of stale indexing and complex syntax trees".
7. Claude Code dropped embeddings. VERIFIED. Boris Cherny on the Latent Space podcast (https://latent.space/p/claude-code), agentic search "outperformed everything. By a lot", judged mostly on internal "vibes" plus some internal benchmarks, and he named index drift and security as other reasons. A widely quoted written version ("Early versions of Claude Code used RAG + a local vector db") appears in a Substack that I could only reach as a secondary quote, so I did not verify that exact wording at the original post.
8. Single runs are noisy. VERIFIED (item 1). Up to 30 times variation across runs of the same task. A single paired run per task is weak evidence.

### 3.2 Retrieval method comparison

| Method | Evidence | Status |
| --- | --- | --- |
| Exact and regex (grep, glob) | Claude Code default. SWE-agent and Anthropic's SWE-bench harness use shell search and file view (https://www.anthropic.com/engineering/swe-bench-sonnet: only a bash tool and an edit tool). Augment reports grep matched embeddings on SWE-bench because repos are small and keyword-rich, with embeddings needed for huge repos and unstructured text. | Cherny and Anthropic VERIFIED. Augment only through a secondary write-up (https://jxnl.co/writing/2025/09/11/why-grep-beat-embeddings-in-our-swe-bench-agent-lessons-from-augment), so INFERRED. |
| BM25 / lexical ranking | Sourcegraph Cody uses "an adapted form of the BM25 ranking function alongside other signals" and left embeddings behind because of third-party code upload, admin complexity and vector DB scale (https://sourcegraph.com/blog/how-cody-understands-your-codebase). In LocAgent's table, BM25 reached 61.68% file Acc@5 versus 80.29% for E5-base-v2 and 84.67% for CodeRankEmbed. | VERIFIED |
| Dense embeddings | Cursor trained its own embedding model on agent traces. Semantic search gave 12.5% higher answer accuracy on average (6.5 to 23.5% by model), 0.3% higher code retention (2.6% on 1,000+ file repos), and 2.2% more dissatisfied follow-ups when absent (https://cursor.com/blog/semsearch). The page reports no token or cost data. Continue indexes with embeddings plus keyword search, reranks with an LLM, and has deprecated its @codebase provider (https://docs.continue.dev/reference/deprecated-codebase). | VERIFIED. Cursor numbers are first-party A/B results with no cost figure. |
| LLM plus embedding hybrid for localization | Agentless (arXiv 2407.01489). File-level localization by LLM over a repo tree, plus embedding retrieval (text-embedding-3-small, 512-token chunks), keeping files both find. Ground-truth file found in 78.67% (LLM), 70.33% (embedding with folder filter), 81.67% combined. Whole pipeline $0.70 and 78,166 tokens per issue, 32.00% on SWE-bench Lite. Skeleton-format element localization cost $0.02 versus $0.15 for full files. | VERIFIED (https://arxiv.org/abs/2407.01489) |
| Symbol and graph | Aider repo map. Tree-sitter definitions and references, a file-level dependency graph ranked by a graph algorithm, default budget 1k tokens (`--map-tokens`), expanded when no files are in chat (https://aider.chat/docs/repomap.html, https://aider.chat/2023/10/22/repomap.html). LocAgent (arXiv 2503.09089, ACL 2025). A heterogeneous code graph with SearchEntity, TraverseGraph and RetrieveEntity tools, 92.70% file Acc@5 with a fine-tuned 32B model versus 61.68% for BM25, about 86% lower cost than Claude-3.5 localization ($0.09 versus $0.66 per example), but only a 2.55 point Pass@10 gain downstream for the 32B model. | VERIFIED |
| Iterative retrieve-generate | RepoCoder (arXiv 2303.12570). Over 10% better than in-file completion. CodeRAG-Bench (arXiv 2406.14497). Retrieval gives gains, but "current retrievers still struggle to fetch useful contexts especially with limited lexical overlap". These are completion and generation settings, not agent cost studies. | VERIFIED abstracts only |

### 3.3 Reading the evidence together (INFERRED)

- Embedding retrieval helps answer quality on large repos and on vague queries (Cursor, Agentless combination, LocAgent). Lexical plus symbol structure covers most of the same ground on keyword-rich code at far lower operating cost and with no staleness or upload risk (Claude Code, Cody, Augment).
- No source I found shows an embedding or graph tool lowering billed tokens per resolved task under prefix caching on an agent loop. The only controlled cost study (Context Has a Price) found retrieval packages cost more. Vendor numbers I found (claude-context "about 40% token reduction", Codebase Memory MCP "121x", semble "98%") are VENDOR CLAIMS against naive baselines such as grep plus whole-file reads. The claude-context README gives no method on the page I read (https://github.com/zilliztech/claude-context). Do not budget against those numbers.
- Therefore the testable hypothesis for Leverframe is narrow, a locator that returns definition-first, self-sufficient rows lets the model skip several grep, read and re-read turns. The saving has to exceed the cost of the tool definitions, its results sitting in history, and any extra turns it triggers.

### 3.4 Cost arithmetic (INFERRED from verified prices)

- Every token in a tool result enters the cache once, and the model re-reads it on each later turn. A 2,000-token result followed by 40 more turns costs about 2,000 x 0.1 x 40 = 8,000 fresh-equivalent input tokens at a 0.1 read price (4,000 at 0.05), plus the write premium. Large results are expensive even when cached.
- Every extra turn re-reads the whole prefix. A 100,000-token prefix at 0.1 costs 10,000 fresh-equivalent tokens per turn. A tool call that does not remove at least one turn is a net loss.
- A static map of about 1,000 tokens (Aider default) over 50 turns costs about 5,000 fresh-equivalent tokens at 0.1. It pays back only if it removes roughly one or more exploration turns in a typical task. This is a hypothesis, not a measured result.

## 4. GitNexus assessment

### 4.1 What it exposes (VERIFIED from local files, the installed gitnexus 1.6.12 package, the skill docs, and CLI output)

- Index: .gitnexus/ is 249 MB on disk (144 MB LadybugDB graph, 34 MB parse cache, 71 MB parsed-file cache) and is git-ignored. meta.json. 957 files, 23,131 nodes, 65,935 edges, 910 communities, 886 processes, 0 embeddings. Content retention is full.
- Graph schema (.claude/skills/gitnexus-guide/SKILL.md). Nodes File, Folder, Function, Class, Interface, Method, Community, Process, Route, Tool and others. Edges CALLS, IMPORTS, EXTENDS, IMPLEMENTS, DEFINES, CONTAINS, HAS_METHOD, ACCESSES, STEP_IN_PROCESS and more. Optional --pdg layers for control and data dependence and taint, not present in a default index.
- Tools. Query (execution flows for a concept), context (callers, callees, processes for one symbol), impact (blast radius), trace (shortest call path), detect_changes, rename, cypher, explain, pdg_query, check, route_map, shape_check, api_impact, tool_map, group tools for cross-repo, list_repos.
- Search. The query tool description says hybrid ranking, BM25 keyword plus semantic vector search merged by reciprocal rank fusion (constant 60). In this index the semantic half is off, `gitnexus doctor` reports the VECTOR extension unavailable, semantic support exact-scan only, and meta.json shows 0 embeddings. A query response showed vector 4.8 ms against bm25 90.6 ms. So today this is BM25 over symbol and file content plus graph expansion.
- Per-file hashes. Meta.json holds a sha256 for each of the 957 files. I checked CLAUDE.md and CHANGELOG.md against shasum and both match. So a per-file freshness check is possible with the same digest type the retriever already uses.

### 4.2 Output size and latency (VERIFIED, measured here)

| Command | Wall time (CLI, sequential) | Output |
| --- | --- | --- |
| query "local retrieval workspace search" | 2.8 s | 7.3 KB |
| query "prompt cache session affinity header for codex backend" | 2.2 s | 6.5 KB |
| same, with --content | 2.0 s | 48.0 KB (about 12K tokens at 4 chars per token, INFERRED) |
| query "sessionCacheKey" -l 3 | 5.4 s (parallel load) | 1.9 KB |
| context createWorkspaceRetriever | 2.6 s | 1.6 KB |
| context runRetrievalCommand --content | 2.0 s | 4.0 KB |
| impact runRetrievalCommand --direction upstream | 1.9 s | 1.0 KB |
| augment sessionCacheKey | 5.4 s (parallel load) | 0.2 KB |

The wall times include the pnpm and Node start-up of the CLI wrapper. The engine reported about 91 ms for the BM25 step. A persistent MCP server would avoid the start-up cost, which I did not measure.

Relevance sample. For the natural-language cache query the top process and the first symbol were right (sessionCacheKey), but four of the five processes it returned had no link to the query (for example Dispatch to SecurityError), and the definitions list was mostly test files. For the exact identifier query the result was precise. So it behaves like a good symbol locator and a noisy concept search.

### 4.3 Could it back the retrieval tool?

Yes in part, no as a replacement.

Good fit:
- Definition and caller lookup with line ranges (startLine and endLine on every symbol), which the current tool lacks. context gives callers and callees in under 2 KB.
- Ranking definitions above usages, and enclosing-symbol ranges, without Leverframe writing a parser.
- Cross-repo groups exist (group_list, group_sync, repo "@group" in query).

Poor fit:
- The default query response targets flows, not for "give me five locations". A thin adapter would have to drop processes and return only {name, kind, path, startLine, endLine}, then let Leverframe's own reader supply bytes and sha256.
- Staleness. Status reports "last analyzed on 'main'" while the branch is fix/chatgpt-codex-backend, and the working tree has uncommitted edits (git status shows modified src files). The index covers commit 9f8d096 only. Dirty or new files are invisible. VERIFIED by running status and git status.
- Weight. A 249 MB native index, a native module, and a pnpm dlx runner. Users of Leverframe in their own workspaces will not have it. This also contradicts the spec constraint "no persistent source cache" if Leverframe were to create or own the index. Using an existing user-owned index is different, but still new coupling.
- The index stores full content (contentRetention full). I did not verify whether it skips credential-named files. Treat as an open question before exposing any of its text to a model.
- Concept search is noisy as shown above, and embeddings are off.

Recommended shape. An optional "locator" adapter that activates only when .gitnexus/meta.json exists, its lastCommit equals HEAD, and the file in question has an unchanged sha256 in fileHashes. On any mismatch fall back to the built-in lexical locator. Keep the exact-read path and sha256 check in Leverframe, so freshness stays decided by live bytes.

## 5. Risks

### 5.1 Tool output size versus cache
- Claude Code caps MCP tool output at 25,000 tokens by default. VERIFIED in the installed binary 2.1.325 (a function reads MAX_MCP_OUTPUT_TOKENS and otherwise a server flag, otherwise the constant 25000) and the MCP server can set an `anthropic/maxResultSizeChars` _meta key. The public docs page I fetched cut off before its output-limits section, so I rely on the binary here.
- That cap is far too high for this use. Section 3.4 shows each returned token is re-read every later turn. Keep search under about 1.5 KB and reads under about 2 KB, as today, and set hard byte caps per row count and per snippet.
- Tool definitions are in the cached prefix. VERIFIED for Anthropic (tools, then system, then messages, and any tool change invalidates everything) and OpenAI (tool names, descriptions, schemas and order must match). Adding the MCP server changes the prefix once. After that the two definitions must stay byte-identical. The code has fixed descriptions, a fixed name order and TOOL_VERSION, which is right. Do not add anything dynamic such as the repo name to a description.
- Claude Code tool search is on by default for supported models, which defers MCP tool definitions and announces tool names later (VERIFIED from the docs page excerpt). I could not read the full section. On the ChatGPT plan route Leverframe's append-only flag (LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS=1, in docs/backend-caching.md) must be on so a late declaration does not rewrite the prefix. The plan includes a test for this in tests/retrieval-prefix.test.ts.
- Results that go into history are never removed by Leverframe under Preserve prefix. Large early results therefore keep costing. This favors small rows and a read ceiling.

### 5.2 Stale index
- Current tool. No index to go stale. The sha256 check on read gives a clear stale status. Good.
- A new lexical index must key on per-file sha256 or mtime and size, rebuild lazily, and live in memory only. A stale hit that returns a wrong line range is worse than no hit.
- GitNexus. Stale by design between analyze runs (section 4.3). Claude Code hooks can prompt a reindex after commits, but not after every edit (README of gitnexus 1.6.12).
- Branch switches and worktrees: .claude/worktrees exists in this repo. Each worktree is a different root, so each needs its own registration and its own index.

### 5.3 Security
- Symlinks. The implementation is strong (lstat per component, O_NOFOLLOW, inode and device match, realpath equality, tracked-membership check on read). A risk remains for tracked symlinks pointing outside the root, which the tool rejects as non-files. Submodule gitlinks appear in ls-files as directories, and the isFile check rejects them (INFERRED).
- Secrets. Filename patterns are narrow (section 2.3, item 6). Source content is not scanned. The tool would return a tracked test fixture that holds a key. Add a content scan for common key prefixes and private key headers, or a deny-list config, before widening search to all tracked files.
- Registration grants the agent tracked text, and the doc says register only in a trusted checkout. Treat returned source as untrusted data that could contain prompt injection. The tool descriptions say so, which is good but is not a control.
- Claude Code stores local scope config in ~/.claude.json under the project path (VERIFIED from the MCP docs). Not committed, so it does not leak into a repo.
- Diagnostics hold no paths, queries or source. Errors return a fixed string. Good.

### 5.4 Multi-repo
- One server serves one Git top-level. The server rejects a monorepo subfolder ("Choose the Git worktree root"). Multi-root work needs one registration per root, and Claude Code lists each as a separate MCP server, which adds definitions to the prefix per server.
- Cross-repo symbol lookups are not supported. GitNexus has groups for this, but they depend on its own contract registry.
- Submodules and nested repos. Search covers only the parent index.

## 6. Recommendations for the follow-up plan (ordered by expected value per effort)

1. Fix the scan cap with a process-lifetime in-memory index. At server start, or lazily on first search, build an inverted index of identifier tokens and paths from git ls-files, keyed by (path, sha256 or mtime and size). Keep the 64 KiB per-file and secret filters. No disk, no embeddings, no model calls, so it stays inside the current spec constraints. This removes the alphabetical blind spot and the 16 MB per search read.
2. Make each row self-sufficient and definition-first. Add kind (definition, usage, path), the enclosing symbol name, and a capped single-line snippet (for example 120 characters). Rank definitions, then exact path or basename, then usages. Return the enclosing symbol range so one read covers the function. Cap total search output near 1.5 KB. Rationale. Extra commands raise cost (section 3.1, items 2 and 3), and Aider and Agentless show skeleton-level summaries are cheap ($0.02 skeleton versus $0.15 full file in Agentless).
3. Keep the tool surface tiny and byte-stable. Two tools, fixed descriptions, fixed order, no per-session text. Version any change as a deliberate prefix reset and document it.
4. Consider one static repo map as an arm C experiment, not a default. Generate it from HEAD with deterministic ordering and a fixed budget near 1,000 tokens, place it once at session start, and never refresh within a session. Test it against the tool-only arm. Reasoning in section 3.4.
5. Add an optional GitNexus locator adapter (section 4.3) behind a freshness check, off by default. Measure it as a separate arm so the cost of the extra dependency is visible.
6. Strengthen the evaluation before spending on agent runs.
   - Add an offline localization benchmark with no model calls, take historical commits in the repo, use the commit message as the query, and score Acc@1, Acc@5 and the rank of the touched files for grep-like, BM25, and GitNexus. Agentless and LocAgent both use this kind of file-level accuracy (sources in section 3.2). Tune ranking here first.
   - In the paired pilot, run each task more than once per arm, or raise N, because same-task runs vary by up to 30 times in tokens (section 3.1, item 8). Simulate the bootstrap power of the minus 5 point resolution bound at N=30 before relying on it.
   - Report modeled cost at several cache read prices (0.025, 0.05, 0.1, 1) from the same counters, because the sign of the effect changes with price (section 3.1, item 5).
   - Gate also on mean commands per task and repeat reads, since the paper links cost to extra commands.
   - Build an importer from Leverframe usage logs to the pair JSON so runs are not hand-assembled.
7. Harden eligibility. More secret filename patterns, an optional ignore file, and a content scan for key headers. Decide how to handle tracked files over 64 KiB (they are silently skipped today, so large generated or minified files are invisible, which is probably right, but say so in the tool description or the truncated flag).
8. Multi-root. If needed, allow a list of roots in one server with a root-qualified path, rather than one MCP server per root, so the prefix does not grow per repo.

## 7. Open questions
- Does the full Claude Code docs section on MCP tool search say whether a registered server's tools stay deferred across turns or load after first use? I could only read an excerpt. This changes whether the retrieval definitions sit in the prefix.
- What is the real latency of the current search on a 954-file repo? I did not run the server.
- Does GitNexus skip credential-named files when it stores full content? Not verified.
- The exact primary post for the "Early versions of Claude Code used RAG + a local vector db" quote. I verified the podcast quote, and the written quote only through a secondary page.
- Whether Opus-written changes on fix/chatgpt-codex-backend touch retrieval files. I did not inspect the dirty tree beyond git status.

## 8. Sources

Local (all read). Src/retrieval/evaluation.ts, stdio-server.ts, workspace-files.ts, workspace-retriever.ts, src/retrieval-command.ts, docs/local-retrieval.md, docs/superpowers/specs/2026-11-19-local-retrieval-design.md, docs/superpowers/plans/2026-11-19-local-retrieval.md, docs/CONTEXT-SELECTION.md, docs/context-evidence.md, docs/backend-caching.md, .gitnexus/meta.json, .claude/skills/gitnexus-guide/SKILL.md, gitnexus 1.6.12 package dist (hybrid-search.js, tools.js) and README, Claude Code binary 2.1.325 strings.

Web:
- https://arxiv.org/abs/2611.22238 and https://arxiv.org/html/2611.22238v1 (Context Has a Price)
- https://arxiv.org/html/2604.22750v3 (How Do AI Agents Spend Your Money?)
- https://arxiv.org/abs/2407.01489 and https://arxiv.org/html/2407.01489 (Agentless)
- https://arxiv.org/html/2503.09089 (LocAgent)
- https://arxiv.org/abs/2405.15793 (SWE-agent, abstract only)
- https://arxiv.org/abs/2303.12570 (RepoCoder), https://arxiv.org/abs/2406.14497 (CodeRAG-Bench), https://arxiv.org/abs/2310.06770 (SWE-bench, abstract only, no BM25 setting visible on that page)
- https://aider.chat/docs/repomap.html and https://aider.chat/2023/10/22/repomap.html
- https://cursor.com/blog/semsearch
- https://sourcegraph.com/blog/how-cody-understands-your-codebase
- https://docs.continue.dev/reference/deprecated-codebase
- https://www.anthropic.com/research/effective-context-engineering-for-ai-agents
- https://www.anthropic.com/engineering/swe-bench-sonnet
- https://latent.space/p/claude-code
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- https://developers.openai.com/api/docs/guides/prompt-caching
- https://code.claude.com/docs/en/mcp (excerpt only, output-limit and tool-search sections truncated)
- https://github.com/zilliztech/claude-context (vendor claim, no method on page)
- Secondary or vendor, not verified: https://jxnl.co/writing/2025/09/11/why-grep-beat-embeddings-in-our-swe-bench-agent-lessons-from-augment, https://particula.tech/blog/semantic-code-search-vs-grep-coding-agents, https://robertheubanks.substack.com/p/anthropic-replaced-their-rag-pipeline
