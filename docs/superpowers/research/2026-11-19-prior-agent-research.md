# Prior research recovery. Caching and retrieval (Codex sessions Nov 15 to 19, 2026)

Author, research agent 03. Read-only work. No repo edits, no ~/.leverframe access, no provider requests. Web checks used public pages only.

Labels used below:
- [V] verified by me against a primary source (URL or file and line given)
- [I] inferred, with the reasoning stated
- [S] stated by an earlier session and not independently re-checked by me

## 1. What I read and what I did not

Read in full:
- docs/local-retrieval.md, docs/backend-caching.md, docs/codex-subscription-usage-investigation.md
- docs/superpowers/specs/2026-11-19-local-retrieval-design.md and 2026-11-19-openai-cache-recovery-design.md
- docs/superpowers/plans/2026-11-19-local-retrieval.md and 2026-11-19-openai-cache-recovery.md
- docs/context-evidence.md and src/context/vector-memory.ts (for the "planned but not built" question)
- The Context Has a Price paper (arXiv 2611.22238v1, full HTML text, 109k characters)

Codex transcripts, I converted all 65 rollout files under ~/.codex/sessions/2026/11/ to text and indexed them. The sources are the 15th to the 19th only. No earlier month exists on this Mac, and ~/.codex/archived_sessions does not exist. So the Nov 2 to Nov 18 Codex backend era (the 96% to 98% cache period) has no transcript here. Only the repo docs and git history describe it.

Relevant transcripts (short ids are the last six characters of the rollout id):
- Parent session 2026-11-19T07-18-46 (b933d3, 16 MB, cwd leverframe). It holds all the cache and retrieval work. I read all 42 user turns and every assistant message in full.
- About 33 forked child sessions of that parent (07-24 to 13-28). They carry the same opening prompt because they inherit context. I read the first and last user turn and the last assistant message of each, plus the full assistant text of the audit fork 418469.
- Out of scope and not read for content, 11-15 and 11-18 (MacBook cleanup, MCP restore), 11-16 and 11-17 (the "what-did-i-say-to-you" hook project, unrelated to caching or retrieval), 11-19 homelab, settings.json and WDISTY removal sessions.
- Encrypted inter-agent task messages (the "gAAAA..." blobs) cannot be read. Child agent briefs are therefore unknown. Only their final replies are visible.
- Reasoning text is not stored in the rollouts. Design rationale is visible only through assistant messages, tool calls, and the written docs.

Privacy note, one unrelated Nov 19 homelab session contains a plaintext device password and the session headers contain account identifiers. I copied none of it.

Scratch files, the sessions wrote no research files outside the repo. Only test logs exist (/tmp/leverframe-cache-diagnostics-*.log, /tmp/leverframe-cache-recovery-final.log, /tmp/leverframe-cache-route-check.log, many /tmp/leverframe-vitest-*). ~/Development/research holds only unrelated datasets. /tmp/lf-cache-investigation and /tmp/lf-research/02-retrieval.md belong to other agents and I did not use them.

## 2. Timeline reconstructed from the parent session (times are UTC as logged in the rollouts)

1. 06:20 User reports HTTP 400 "gpt-6.2-astra not supported when using Codex with a ChatGPT account". Agent hypothesis, Leverframe sent Responses Lite version 0.159.2 while OpenAI requires Codex CLI 0.166.0 or later. The agent wrote the investigation notes and stated plainly that it had not captured the failing headers or the server decision. [S, confirmed in docs/codex-subscription-usage-investigation.md]
2. 06:24 to 06:36 Agents add a new provider openai-chatgpt-plan (public api.openai.com Responses, store false, stream true) and bump the legacy route to 0.166.0. The assistant said live Astra and Sol access "still needs verification".
3. 06:37 to 06:52 User asks to delete the old route "first, so we straighten everything, then we test". Child agents delete the Codex device login, token refresh, model discovery, the Responses Lite WebSocket transport, Codex quota telemetry, and the session-id header. The user's reason was avoiding redundancy. No session compared cache behavior of the two routes before deleting.
4. 06:58 to 07:05 Version 0.5.7 committed as f0a98a5 and installed.
5. 07:12 Tool schema 400 (uniqueItems) fixed with strict false. 07:14 user asks for the latest OpenAI caching techniques. The agent moves GPT-6.2 instructions into a leading developer message.
6. 07:22 User asks for a per-provider caching audit using arXiv and primary sources, plus the slow startup. Audit written into docs/backend-caching.md. Startup fixed (execution scan of 44.5 s skipped). Cache setting "Preserve prefix (experimental)" added.
7. 07:43 to 08:24 User shows a status line "51% hit, misses 4, likely server side" and later says the 7 day quota climbs fast. Agents add stable tool ordering, reasoning item ID replay, append-only additional_tools (opt-in), prefix diagnostics, API-key developer role. All of it stays inside the request body. Nothing touches headers, endpoint, or transport.
8. 09:17 User asks to "build a small RAG model to help with caching" and wants pro and contra research. Answer at 09:25 and 09:31 (section 5 below). 09:39 to 10:29 spec, plan, and implementation of opt-in local retrieval (46 tests, later 4,040 passing in the full suite).
9. 11:18 to 11:40 Live log analysis of two running sessions. Finding, 519 Plan requests with counters, 219 zero reads, 30.7% token hit rate, 51 Homelab Astra requests with an unchanged outgoing body prefix and zero reads. OpenAI diagnostics returned "unavailable". Cause left open. Cache recovery plan written.
10. 12:24 to 12:39 Two Astra-low QA agents, fixes, release 0.5.8 (9f8d096), install on tux.

## 3. Research questions the sessions asked, and the answers they gave

| Question | Answer recorded | Status |
| - | - | - |
| Why does gpt-6.2-astra return HTTP 400 on the Codex route | Probably an old client_version. Not captured. | Open. Route deleted before testing the fix. |
| Which caching tech does each provider offer and does Leverframe use it | Table in docs/backend-caching.md for ten route families | Partly verified by me, see section 4 |
| Why does Astra miss cache ("likely server side") | Body prefix is stable, upstream reason unknown, OpenAI says "unavailable" | Open. See section 8 |
| Does reasoning item ID loss or tool reordering explain misses | Fixed both. Live effect not measured | Open |
| Should Leverframe add a small RAG model for caching | Not as a first step. Start with exact lookup, location first, opt in, measure cost per resolved task against Preserve prefix | Decision taken |
| Can Leverframe reuse KV state (CacheBlend, RAGCache, AKV) | No, hosted APIs do not expose it | Decision taken, correct by construction |
| Can Leverframe cache whole answers semantically | Not in first experiment, correctness risk | Decision taken |
| Is the weekly ChatGPT allowance driven by cache misses | Unknown, no fresh meter reading | Open |

## 4. Source audit (every cited URL or paper re-checked)

Method, arXiv abstract pages fetched live today, the paper HTML downloaded and searched, vendor pages fetched.

### 4.1 arXiv and papers

| Citation in repo or sessions | Resolves | What it is | Does it say what the docs claim |
| - | - | - | - |
| 2611.22238 Context Has a Price | Yes. Submitted Nov 17 2026, v1, 12 authors, first author Zerui Yang | Coding agents, SWE-bench, open models | Mostly yes. Details in 4.2 |
| 2610.34817 Silent and Costly (Zhang et al.) | Yes. Submitted Oct 26 2026. First author Ying Zhang | Study of 120 prompt-caching PRs in 10 agent systems, tool CacheLint | Yes. Abstract says mis-integrations are request-side misconfiguration or read-side usage miscount, and most fail silently |
| 2606.17016 TokenPilot | Yes. Jun 15 2026, v2 Aug 28 | Ingestion-aware compaction plus batched eviction | Yes. Abstract reports 61% and 56% cost cuts isolated, 61% and 87% continuous, on PinchBench and Claw-Eval. Not coding agents. Repo docs make no numeric claim from it |
| 2601.15335 ToolCaching | Yes. Jan 20 2026 | Caching of repeated tool calls with freshness rules | Yes |
| 2611.02498 Semantic caches leave their error budget unspent | Yes. Nov 2 2026, Cui, Ma, Tang | Semantic cache correctness (vCache comparison) | Yes as "reused answers can be wrong". It is a web-service query cache paper, not a code paper |
| 2405.16444 CacheBlend | Yes. May 2024 | KV fusion for RAG, needs server access | Yes |
| 2404.12457 RAGCache | Yes. Apr 2024 | Multilevel KV cache for RAG | Opened by the agent, not cited in the docs |
| 2610.28577 (cited in chat as "AKV") | Yes. Title is "Cache Engineering for Agents", Oct 20 2026. Abstract names the AKV serving engine and a 27.7% cost cut | Needs a custom serving engine | Yes |
| 2606.30560 TraceLab (cited inside 2611.22238) | Yes. Jun 29 2026 | Trace of about 4,300 Claude Code and Codex sessions | Abstract says "high but imperfect prefix cache hit rates". The 95.6% figure is quoted by 2611.22238, I did not find it in the TraceLab abstract |
| 2510.24699 AgentFold, 2412.15605 Cache-Augmented Generation, 2312.07104 SGLang, 2403.12968 LLMLingua-2 | All resolve | Background only | Not used in the repo docs |
| RepoCoder, aclanthology 2023.emnlp-main.151 | Yes. EMNLP 2023, pages 2471 to 2484 | Iterative retrieval for repo-level completion | Yes. But the paper is about completion with a similarity retriever, not agent tool retrieval, so it only weakly supports an exact-lookup design |

Result, no broken arXiv IDs. No ID points at the wrong paper. One loose end, the repo or the sessions cited vCache as an openreview PDF (openreview.net/pdf/6dd63f56...). My fetch returned only a browser-verification page, so I could not verify that link.

### 4.2 Claims drawn from 2611.22238 and how they hold up

[V] Retrieved code cut read and search commands by 18% to 34% and raised modeled cost by 33% to 42% at a cache price of 0.1 (abstract and Table 4).
[V] Exact repeated-block references, cost plus 4.0% at c=0.1 and plus 4.4% at c=1, commands 92.1 to 98.1, resolution 93 of 115 versus 92 of 115, fixed-action replay had predicted minus 4.47% (Section 5 and Appendix H text).
[V] Concurrent conditions share cache prefixes. Removing that sharing moved the evidence-package premium from plus 8% to plus 36%. This supports the "separate warmed sessions" rule in the pilot.

Corrections and omissions in how the repo uses the paper:
1. The "4% exact-reference pilot" is a context removal method (old observations replaced with references). It is the analogue of Leverframe's existing tool-result dedupe in docs/context-evidence.md, not of retrieval. The design spec and docs/local-retrieval.md use it as a reason to start with locations, which stretches the evidence. [V]
2. The paper's costly arm pushed about 14K tokens (up to 1,000 lines) of dense-retrieval and code-graph output into the prompt, ranked by an embedding code-search model plus a graph retriever. That is not exact lexical lookup. The agent pulled nothing. Transfer to a pull-based exact tool is an assumption. [V, I]
3. In the paper the authors replaced the package with an index of locations at the first edit or at turn 8. It still cost 33% to 42% more. Keeping it to the end cost plus 80% to plus 127%. [V]
4. Positive results the repo never mentions, replacing the package with its location index paid off in 91% to 97% of runs and saved about a quarter of cost. Three candidate functions alone (about 1.2K tokens) cost within minus 12% to plus 5% of no evidence. Appending the retrieval ranking to the agent's own localization answer cost no tokens and lifted function Acc@10 by 14 to 20 points on three models. [V, Section 4]
5. The paper established no resolution gain for the package, with or without the agent running tests. [V]
6. Appendix H (digests with recall) says "No run used recall" and "this study therefore does not establish the benefit of retrieval itself". So there is still no empirical support, from this paper, for a recall or retrieval tool saving money. [V]
7. The paper models cache price c at 0.1 and 0.025 to 1. GPT-6.2 Astra and Sol read at 0.05 on the API, so a cache break costs 20 times a read instead of 10. [V for 0.05, see 4.3]
8. Models, scaffold, and tasks differ, Qwen and GLM open models in mini-SWE-agent and SWE-agent on vLLM, not GPT-6.2 or Claude Code. [V]

### 4.3 Vendor documentation

| Claim in repo or sessions | Source | Result |
| - | - | - |
| GPT-6.2 Astra and Sol cached read cost 0.05x. 30 minute write 1.25x. 12 hour write 2.5x. Minimum cacheable 1,024 tokens | https://developers.openai.com/api/docs/guides/prompt-caching | [V] verbatim |
| GPT-6.2 appends top-level instructions after input, outside cache, billed uncached. Put reusable instructions in a first developer message | same URL | [V] verbatim |
| "OpenAI handles cache routing automatically on GPT-5.6 and later" | same URL | [V] but the docs omit the next caveat on that URL: "Cached states live on individual machines, where traffic above 15 requests per minute can lead to overflow routing." Also "Keys influence routing, they do not pin requests to a machine or guarantee a cache hit." No session read in the transcripts mentions the 15 per minute figure |
| Diagnostics outcomes. "unavailable" is inconclusive | https://developers.openai.com/api/docs/guides/prompt-caching/diagnostics | [V]. The page also says unavailable is returned when "the model does not support diagnostics" or "the comparison is not ready". So "unavailable on every request" could mean unsupported on this route. Not considered in the sessions |
| Keep the prefix unchanged, use additional_tools, shortening a tool result or summarizing old turns breaks the cache, the API will drop reasoning items after a prefix change | https://developers.openai.com/api/docs/guides/keep-prefix-unchanged | [V] verbatim. The reasoning drop rule is new to the repo docs and matters for any history rewrite |
| ChatGPT plan preview. Store false, stream true, no previous_response_id over HTTP, additional_tools supported, hosted tool_search unsupported, prompt_cache_retention must be omitted | https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations | [V]. The page says nothing about caching, cache keys, session headers, or affinity |
| Same for profiles-and-sessions and models-and-inference pages | https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference | [V] nothing on caching or session headers. It says: "Use the public Responses API endpoint above for this ChatGPT plan usage flow, do not point it at ChatGPT's backend-api endpoints." |
| Codex source. ChatGPT derives cache affinity from the Responses session-id header | https://github.com/openai/codex/blob/083bf59b6b01582f62171249f6a6ff0686928229/codex-rs/core/src/client.rs line 812 | [V] at a pinned commit (latest commit touching that file as of Nov 19 2026 09:36 UTC). The repo docs linked blob/main, which moves. The same file (module doc, line 11 to 13) describes the x-codex-turn-state token "used for sticky routing", and sets x-client-request-id, thread id, and a routing hint header (lines 1700 to 1715) |
| Claude Code MCP. Stdio add syntax, local scope default stored in ~/.claude.json, tool search on by default | https://code.claude.com/docs/en/mcp | [V]. The page has no stdio example that sets local scope explicitly, but states local is the default. The docs command is valid. The tool search section was cut off in my fetch |
| Claude Code status line prompt_cache fields (hit_ratio, misses, ttl 5m or 1h, last_miss_cause includes likely_server_side) | https://code.claude.com/docs/en/statusline.md lines 385 to 414 | [V]. ttl is Claude Code's own label ("5m" or "1h"), computed from provider cache tokens. It is not an OpenAI retention fact |
| Pro and Business subscribers can claim API credits | https://developers.openai.com/api/docs/guides/chatgpt-api-credits | [V] with conditions (subscription at least 7 days old, owner of both accounts, same email) |

## 5. The RAG pro and contra research, as it actually happened

The user asked for pro and contra (hardware ignored) at 09:17. The research was thin. The parent made about six web lookups, 2611.22238 (abs and HTML), 2606.17016, 2404.12457, 2611.02498, RepoCoder, and searches on semantic cache errors and hybrid lexical retrieval. Delivered conclusions:

Pro (as stated):
- Opt-in local retriever can cut repeated searches and reads.
- The agent can reuse version-checked source results.
- Evidence appended after the stable prefix keeps the cache.

Contra (as stated):
- Shorter prompts can cost more when they replace cached tokens with fresh ones or add turns (33% to 42%, 4%).
- Semantic similarity is weak evidence of correctness for the current repository state.
- KV-level methods are out of reach on hosted APIs.

Decision, start exact, location first, opt in, one fresh MCP server per workspace, compare cost per resolved task against Preserve prefix with 30 paired tasks. Embeddings only "if they improve retrieval". Final answer reuse excluded.

What was not researched (gaps I can name from the transcripts):
- No survey of how shipping coding agents retrieve (grep and glob style agentic search versus embedding indexes), no SWE-bench agent ablations of lexical against dense retrieval, no Claude Code or Codex vendor guidance on retrieval tools.
- No measurement of how often agents choose a new MCP tool over Grep, Read, or Glob. The pilot would measure it, but the design assumes adoption.
- No look at the cost of adding an MCP tool definition to the first request on each route, beyond the fixture saying the prefix holds.
- No analysis of retrieval output size in the paper's terms (the three-function result suggests the 2,048 byte read cap is in the cheap zone, but this is [I]).

## 6. Decisions taken (with where they live)

1. Retrieval is opt in per workspace, local, read only, no embeddings, no model calls, no remote index, no persistent source cache. (spec constraints)
2. Two stable MCP tools, search_locations (max 5 rows, 256 candidate files, 64 KiB per file) and read_source_range (20 lines, 2,048 bytes). Source appears only in tool results. (spec, src/retrieval/*)
3. In-process LRU of 64 exact read results, 5 minute window, revalidated by file bytes. It saves extraction work only. It does not reduce tokens or change provider caching. [V from doc text]
4. Offline evaluator with a pass gate, at least 30 pairs, at least 10% lower spend per resolved task, one-sided 95% bootstrap bounds on cost and on resolution (no worse than minus 5 points), 2,000 resamples, seed 20261119, cacheIsolation must carry the value verified. Missing counters stay null. (src/retrieval/evaluation.ts, 178 lines)
5. Preserve prefix is the control arm. ChatGPT Plan arms both use LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS=1.
6. Leverframe makes no automatic history rewriting more aggressive until someone measures it. (backend-caching.md)
7. For ChatGPT Plan, keep full history over HTTP, store false, no previous_response_id, implicit caching, default lifetime. Local diagnostics on by default. (cache recovery spec)
8. Treat missing usage as unknown, never zero.
9. The user ruled, tests and Claude Code or provider calls stay with the user. QA agents run at Astra Low.

## 7. Rejected or deferred alternatives

- Embeddings or a "small RAG model" first, deferred. vector-memory.ts only validates 1,024 dimension encrypted rows and no retriever uses it. [V, src/context/vector-memory.ts]
- KV cache reuse (CacheBlend, RAGCache, AKV), rejected, needs server state.
- Semantic answer cache (vCache style), deferred, correctness risk.
- TokenPilot style batched eviction, "trial on captured fixtures", not built.
- ToolCaching style exact caching of read-only tool results Leverframe controls, only partly done through the 64 entry read cache.
- Pushing a retrieved package into the opening prompt, rejected by the paper evidence.
- Workspace "stable packet" frozen at session start or after compaction, described in backend-caching.md, not built.
- Same-connection WebSocket continuation, deferred as a "separate follow-up". See section 8, this is the main item the route finding overturns.
- Explicit breakpoints and 12 hour retention, API-key route only. The Plan route must omit prompt_cache_retention.
- Prewarming, only if first-token latency justifies a separate write.
- Request pacing and a concurrency limit, only if overlap predicts misses.
- A Luna effort comparison (max effort, 34 requests, 157K output tokens), separate arm.

## 8. What the Nov 19 route finding invalidates or weakens

Fact base [V]:
- Commit f0a98a5 (0.5.7, Nov 19) removed this line from the OAuth translation, headers['session-id'] = promptCacheKey. It also deleted about 2,300 lines of Responses WebSocket tests and the whole Codex backend route (see git show f0a98a5 for src/sdk-request-translation.ts and tests/responses-websocket*.test.ts).
- A child agent then rewrote the affinity tests to assert "the absence of the retired session-id header" (session 8bb97e, last assistant message).
- Codex sets cache affinity from that header and also uses a turn state token for sticky routing (pinned source above).
- The public siwc docs mention neither.
- docs/codex-subscription-usage-investigation.md still contains the Nov 1 finding that the missing header was a "confirmed protocol difference" and the Nov 2 fix. The 0.5.7 commit only added a banner that marks the route as retired.

Claims and decisions that no longer stand as written:
1. "The normalized request fingerprints rule out a Leverframe tool or history rewrite ... the upstream cause remains open" (cache recovery design). The code computes the fingerprint from the request body only (ChatGptPlanCacheDiagnostics.prepare takes body, the session key is body.prompt_cache_key). Header, endpoint, host, auth type, and transport changes are invisible to it. So "stable prefix, zero reads" does not show that the request is equivalent to the old route. A Leverframe-side cause, the route switch, is now a primary suspect. [V for the code path, I for the inference]
2. The finding labels (stable-prefix-zero-read) and the support-sample workflow assume the cause lies upstream. If the team restores the route first, the sample volumes the plan expects will shrink or vanish.
3. "Valid session IDs produce stable hashed cache keys" (backend-caching.md ChatGPT plan row). True for the body prompt_cache_key. The header that Codex treats as the affinity source is gone.
4. "OpenAI handles cache routing automatically on GPT-5.6 and later" used to justify no header. This is from the API platform guide, not the ChatGPT backend. Codex source says the opposite for ChatGPT. The 15 requests per minute per key overflow caveat is a second candidate cause for the 51 stable-prefix zero reads when subagents share one key. [I]
5. Baselines of 21.1%, 33.7%, 30.7%, and 60.8% hit rate for ChatGPT Plan come from the degraded route. The sessions presented them as "baselines to beat" and as "workloads differ" explanations. They should not seed targets for the retrieval pilot. The old route logged 96% to 98% per the lead.
6. "WebSocket continuation is a separate follow-up experiment once HTTP evidence supports it". The deleted route already used WebSockets with continuation, and the Nov 1 doc says current config "selects WebSockets with Responses Lite". It is a removed, working feature, not a speculative experiment.
7. The 0.5.7 rationale (HTTP 400 from an old client version) was never tested. The agent patched the version to 0.166.0, said it had not verified live access, and the agents deleted the route in the next user turn. The 400 cause remains unknown. [V from transcript]
8. The claim in the Nov 2 doc that "public OpenAI chat routes now retain request-scoped OAuth cache affinity" is stale for the Plan route.
9. Subagent QA statements such as "Preserve prefix was already enabled" and "Astra cache is working" (07:46) rested on 20 requests from the degraded route.

Not invalidated:
- The Context Has a Price reading and the retrieval design principles (location first, opt in, append after the prefix, measure cost per resolved task).
- Anthropic passthrough (17 of 96 reads in the sample, short sessions) and OpenCode Go (98.1% from cache) findings, plus the usage accounting fixes (unknown versus zero, Go allowance).
- Stable tool ordering, reasoning item ID replay, and the developer-role move. They are correct hygiene. They did not address the main loss.

Consequence for retrieval planning [I], do not run the 30 pair ChatGPT Plan pilot until the team restores the Codex backend route and its header and sees a hit rate near 96% again. At 30% to 60% hit with random zero-read requests, routing luck dominates fresh input per task, and the paired bootstrap would mostly measure that. The paper's own sibling-cache bias point makes the same warning.

## 9. Open questions the sessions left

1. What caused the Astra HTTP 400 on the Codex route (client_version or an access rule)? Not captured.
2. Did the siwc approval cover the Codex backend route or only api.openai.com/v1/responses? Records not found. The public flow docs say not to call backend-api with the siwc token, so the two credentials may differ. (technical contract note only)
3. Whether OpenAI diagnostics return "unavailable" because the route lacks diagnostics support.
4. Weekly allowance effect of any cache change, no fresh meter observation.
5. Antigravity cache reuse and explicit cache object support, no completed usage events.
6. Haiku 5.5 showing 0% in Homelab versus 88.6% in Home Assistant.
7. Whether agents will use the retrieval MCP tools instead of Grep, Read, and Glob. Not measured.
8. Retrieval fixture gap from QA, the provider fixture uses a simplified schema, so the exact MCP generated tool schema is not verified through the gateway. Pilot pass is "provisional" because bootstrap bounds can be narrow when both arms have identical outcomes (QA note, session 57a7d3).
9. A clean checkout of the retrieval branch depends on cache settings that live in other uncommitted work (QA note).

## 10. Retrieval design built versus planned and not built

Built (src/retrieval/*.ts, src/retrieval-command.ts, docs/local-retrieval.md, 4 test files, 46 focused tests at the time) [V sizes, workspace-files 88 lines, workspace-retriever 107, stdio-server 50, evaluation 178]:
- Git tracked file inventory, exact path, basename, case sensitive identifier match, five result cap, SHA-256 per file, stale detection, symlink and credential file rejection, UTF-8 safe clipping, MCP stdio server with two read-only tools, paired evaluator.

Planned or described, not in the repo:
- A stable "workspace packet" at session start or right after compaction, frozen in order for the whole conversation (backend-caching.md, "Retrieval as a cache experiment").
- Integration with the encrypted evidence store (docs/context-evidence.md, leverframe evidence get). The 09:25 message said the retriever would be "built on Leverframe's existing evidence store". The delivered retriever does not use it.
- Embedding retrieval over session memory via vector-memory.ts. Only the row validator exists.
- Tool result caching keyed by workspace, tool version, arguments, and dependent file revisions, including dirty files, across requests. Only the in-process 64 entry cache exists.
- Rate-limited and route-aware evaluation of cache writes on routes with different write lifetimes.
- A replacement of the large package by an index after use (the paper's strongest positive lever). Not in the plan.
- Automatic comparison of retrieval against agent localization (the paper's zero token lever). Not in the plan.

## 11. Reuse guidance for the follow-up planning

1. Treat the cache loss as a precondition. Any retrieval economics on ChatGPT Plan need the restored route first. Use OpenCode Go (98% reads) and Anthropic passthrough as cleaner measurement beds for the retrieval pilot.
2. Re-derive retrieval cost math at the real price vectors, GPT-6.2 reads 0.05x, writes 1.25x (30 min). A tool definition or result that forces one prefix rewrite costs 20 reads. Keep the "append only, bounded at first appearance" rule. OpenAI itself advises shortening long tool output before first send and avoiding edits to earlier items. [V keep-prefix guide]
3. Use the paper's positive levers as hypotheses, small evidence (about 1.2K tokens) stays cheap, the team should index or drop large evidence after use at a batch boundary, and retrieval should supplement localization at zero extra prompt tokens. Mark all of these [I] for Leverframe because the paper has no GPT or Claude data and used push, not pull.
4. Keep paired sessions isolated. The paper shows a plus 8% to plus 36% swing from sibling cache sharing.
5. Fix the dedupe analogy, Leverframe's existing exact tool-result dedupe is the "exact repeated-block reference" case with a measured plus 4.0%. It is also a prefix-rewrite risk on OpenAI per the keep-prefix guide. Keep Preserve prefix as default for GPT-6.2.
6. Verify before relying, the vCache openreview link, the TraceLab 95.6% figure (quoted second hand), and the 15 per minute overflow rule on the actual ChatGPT backend (the public guide is for the API platform).
7. Pin Codex source links to commit 083bf59b6b01582f62171249f6a6ff0686928229 instead of blob/main.
