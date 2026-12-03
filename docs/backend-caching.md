# Backend caching and account switching

Leverframe preserves cache controls and cache identity for the selected endpoint. A correctly formed request can still miss because its prefix changed, its entry expired, or the provider did not retain it. Local protocol checks cannot establish a subscription quota multiplier.

## Backend contracts

| Route | Leverframe behavior | Verification boundary |
| --- | --- | --- |
| Anthropic API Messages | Retains supported cache directives, type and TTL, plus API version and beta headers. Intentional Claude Code identity and billing-line neutralization remains in place. | Provider usage reports reads, writes and optional write lifetimes. |
| Anthropic SDK and Copilot Messages | Maps supported system, tool and message directives. A scoped transport preserves schema-valid nested tool-result controls through the SDK without changing the secure Copilot fetch boundary. | Fake upstreams prove serialization and isolation. GitHub does not publish a raw cache-marker contract for every Copilot endpoint. |
| ChatGPT plan | Sends Codex Responses requests to `https://chatgpt.com/backend-api/codex` with the hashed cache key in both the body and the `session-id` header. Each Claude Code conversation gets its own stable key. GPT-6.2 instructions travel as the leading developer message. | The fallback hashes system instructions and tools, so unidentified sessions can share it. Leverframe leaves cache lifetime at the provider default. Provider cache hits and plan usage effects still require interactive observations. |
| OpenAI API | Preserves a caller cache key and sends reusable instructions as developer messages on canonical GPT-6.2 Responses requests. Claude Messages translation has an explicit-breakpoint path that requires positive model metadata. | Live discovery does not supply the explicit-breakpoint flag yet. |
| Google Gemini and Antigravity | The Google SDK reads Gemini's cache-read count. On Antigravity, measured usage preserves missing cache reads as unknown and retains the reported input total. | Gemini's public API uses implicit caching and supports explicit cache objects on eligible model/API combinations. Antigravity uses its own subscription endpoint and requires its own cache evidence. |
| OpenCode Go | Sends its conversation-routing header and records uncached input, cache reads, cache writes and reported allowance separately on recognized Go Chat Completions endpoints. | The allowance is an OpenCode-reported contribution to the plan limit, expressed in dollars. It remains distinct from balance charges. |
| OpenCode Zen | Uses its scoped session header and reads standard cached-input counters. | Go's allowance reporting applies to Go. |
| Moonshot API | Reads standard cache usage and Moonshot cache writes. Uses the provider's default TTL. | Moonshot documents 5-minute and 1-hour TTL options. The longer TTL increases write cost. |
| Kimi Coding Plan and z.ai Coding Plan | Read standard cached-input counters when the endpoint returns them. | Treat these as distinct subscription endpoints. The Kimi CLI has a cache-key option and z.ai documents implicit caching. Confirm any TTL or allowance behavior for the specific plan. |
| Custom compatible endpoints | Read standard cache fields when the gateway supplies them. | Add provider controls only after confirming the endpoint's contract. |

Anthropic documents explicit and automatic cache controls, supported lifetimes, prefix requirements and usage accounting in its [prompt caching guide](https://platform.claude.com/docs/en/build-with-claude/prompt-caching). Its [Messages API schema](https://platform.claude.com/docs/en/api/http/messages) defines accepted request fields. A null directive means no marker. Malformed controls on translated Anthropic routes receive a local request error before an upstream call.

OpenAI documents implicit and explicit API caching, write costs and cache lifetimes. The ChatGPT plan route follows the Codex client contract instead. Leverframe keeps implicit caching and the provider default lifetime on that route. [OpenAI caching guide](https://developers.openai.com/api/docs/guides/prompt-caching) · [Codex client source](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/core/src/client.rs)

OpenCode describes its session header in the [Go guide](https://dev.opencode.ai/v2/docs/console/go) and its counters in the [Inference API reference](https://dev.opencode.ai/v2/docs/console/api/inference). Gateway input excludes reads and writes, and its output already includes reasoning. Leverframe avoids adding either twice.

Vendor references include [Gemini caching](https://aistudio.google.com/docs/caching), [Antigravity quota](https://antigravity.google/blog/changes-to-antigravity-plans/), [Kimi Platform caching](https://platform.kimi.ai/docs/guide/context-caching), [Kimi CLI provider source](https://raw.githubusercontent.com/MoonshotAI/kimi-cli/main/packages/kosong/src/kosong/chat_provider/kimi.py), [z.ai caching](https://docs.z.ai/guides/capabilities/cache), and [GitHub Copilot usage](https://docs.github.com/en/copilot/tutorials/optimize-ai-usage).

## Reading usage

Measured logs preserve provider fields independently, so known cache-write lifetimes can appear even when the aggregate remains unknown. When ChatGPT Plan reports an input total and omits cache reads, the log records the total and leaves fresh input unknown. Client protocol formatting keeps its compatibility defaults separate. An omitted count establishes neither a cache hit nor a miss.

A November 19, 2026 sample from the last 20,000 MacBook log lines retained one final usage event per request for that UTC date. ChatGPT plan reported positive cache reads in 12 of 44 requests, and OpenCode Go in 79 of 80. These counts show that upstream reuse occurs on both routes. The workloads, models, and session histories differ, so the counts cannot rank provider efficiency or estimate subscription savings.

A later sample on November 19 covered 20 completed GPT-6.2 Astra requests in one Claude session on the ChatGPT plan route. The translated usage log showed cache reads on 14 requests and zero reads on six. Cached input accounted for 1,453,312 of 2,391,406 input tokens (60.8%). The profile had Preserve prefix enabled for the route when checked. Zero reads occurred between large hits seconds apart. These logs capture usage and timing. They lack evidence that the outgoing OpenAI request prefix stayed identical across the affected requests.

The older sample came from Claude-compatible usage logs. The SDK could turn an omitted upstream cache-read count into zero, so the six zeros cannot independently prove six upstream misses. Comparing stored message digests showed that adjacent requests shared all but one to three messages of the previous request. The session showed no ToolSearch activity in the sample. These checks narrow the search to final request translation, upstream cache behavior, and response accounting.

Claude Code computes its status line hit ratio from cached tokens as a share of all session input tokens. Its miss count can include partial reads and applies to the main conversation. The status line shows Claude Code's cache lifetime and most recent miss diagnosis. On the ChatGPT plan route, verify actual reuse with OpenAI's cache-read token counts. Leverframe leaves retention at the provider default. [Claude Code status line fields](https://code.claude.com/docs/en/statusline#prompt-cache-fields)

Effort comes from the route's capability metadata when the provider reports it. Anthropic model discovery preserves the individual effort flags. Its translated requests can now send `xhigh` for models that support it. OpenAI's public model list lacks these flags, so the canonical API-key route uses the documented GPT-6.2 Astra and Sol levels only when its catalog has no explicit list. The ChatGPT plan route uses its own account catalog. Changing top-level effort can affect cache reuse, so hold it fixed during cache comparisons. [Anthropic model list](https://platform.claude.com/docs/en/api/models/list) · [Anthropic effort](https://platform.claude.com/docs/en/build-with-claude/effort) · [OpenAI model capabilities](https://developers.openai.com/api/docs/models)

A follow-up read of the last 24 MB of local inference logs kept one final usage event per request on November 19 UTC. OpenCode Go showed positive reads on 176 of 179 requests and 98.1% of input tokens from cache. ChatGPT Plan showed positive reads on 58 of 159 and 33.7% of input tokens from cache. The 77 shorter Anthropic passthrough requests showed zero reads across 81,798 input tokens. The sample contained no completed Antigravity usage events. Workloads and model mix vary by route, so use these numbers as baselines within each route.

Expanding that read to the last 36 MB found live Anthropic cache reads on 17 of 96 passthrough requests. The largest recorded input was 163,968 tokens. This confirms reuse on the passthrough route. It says nothing about Antigravity or the amount of subscription allowance consumed.

The OpenCode Go Chat Completions token parser recognizes the configured `/zen/go/v1` endpoint and the official `/inference/go` aliases. It retains `opencode.allowance` as `openCodeGoAllowanceUsd` in measured usage when OpenCode supplies the value, including zero. The translated HTTP proxy records it under `upstream_usage`. [OpenCode Go endpoints](https://dev.opencode.ai/v2/docs/console/go) · [OpenCode usage fields](https://dev.opencode.ai/docs/console/api/inference)

Antigravity preserves `thinkingConfig` in its subscription request envelope and unwraps upstream usage for the Google SDK. Its catalog does not report selectable effort levels for the ten models in the local snapshot. The bridge rejects fields outside its subscription contract, including public Gemini's `cachedContent` field. The translated HTTP proxy's `upstream_usage` event distinguishes omitted cache data from explicit zero and reports the upstream prompt total when available. Antigravity cache reuse and support for explicit cache objects still need subscription-specific evidence. [Gemini context caching](https://ai.google.dev/gemini-api/docs/caching/) · [Google usage metadata](https://ai.google.dev/api/generate-content)

The GPT-6.2 ChatGPT plan transport now sends local tools in stable name order. This removes misses from pure tool reordering. A real tool addition or schema change still changes the prefix. Leverframe now also replays the original item ID with OpenAI's encrypted reasoning and accepts older signatures that carry only the encrypted content. The SDK-facing usage keeps omitted reads distinct from explicit zeros. [OpenAI prefix guide](https://developers.openai.com/api/docs/guides/keep-prefix-unchanged) · [OpenAI reasoning guide](https://developers.openai.com/api/docs/guides/reasoning)

New ChatGPT Plan backends record local cache diagnostics by default for all Plan models. Set `LEVERFRAME_OPENAI_CACHE_DIAGNOSTICS=0` to turn them off. On GPT-6.2, launching with `LEVERFRAME_OPENAI_CACHE_DIAGNOSTICS=1 claudeplus` also asks OpenAI to compare a normal request against the recent completed response for the same session, model, and credential. The comparison adds no inference request. OpenAI can return an inconclusive result. [OpenAI prompt cache diagnostics](https://developers.openai.com/api/docs/guides/prompt-caching/diagnostics)

Recent agent research found silent request-side and usage-reporting cache defects. Research on coding agents also found that trimming old tool outputs can raise overall cost when the rewrite loses a reusable prefix. Compare measured input, cached input, and completed work before making automatic history rewrites more aggressive. [Zhang et al.](https://arxiv.org/abs/2610.34817) · [Yang et al.](https://arxiv.org/abs/2611.22238)

The offline regression suite uses real SDK conversion against fake HTTP and SSE responses. It covers endpoint boundaries, valid controls, malformed controls, streaming, cancellation, concurrent calls, and request isolation. Those fixtures do not measure actual provider savings.

## ChatGPT plan route and cache affinity

Leverframe 0.5.7 moved the ChatGPT plan from the Codex backend to the public Responses API at `https://api.openai.com/v1`. That route signed in through a dynamic app registration and sent no `session-id` header. Cache reuse dropped sharply after the move. Local usage logs showed 96 to 98% of input tokens read from cache on every day from November 2 to November 18, 2026, on the Codex backend. On November 19, the new route read 34% of input tokens from cache across 1,772 requests. An offline replay showed that consecutive request bodies were byte-identical prefix extensions on both routes. The body shape did not cause the drop.

The Codex client states that ChatGPT derives cache affinity from the Responses `session-id` header. Leverframe now uses the Codex backend again. [Codex session affinity](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/core/src/client.rs#L812-L820)

### Route and sign-in

- Sign-in uses the Codex device code flow with the Codex client ID at `https://auth.openai.com`. Leverframe refreshes the token with the same client ID.
- Requests go to `POST https://chatgpt.com/backend-api/codex/responses` over plain HTTP streaming. The body keeps `store: false`, `stream: true`, `include: ["reasoning.encrypted_content"]` and the full input. It never sends `previous_response_id`.
- Credentials from the 0.5.7 sign-in no longer resolve. Sign in again with `leverframe providers auth openai-chatgpt-plan`.
- Model discovery reads `https://chatgpt.com/backend-api/codex/models` with `client_version=0.170.0`, as Codex does with its own version.
- The client version defaults to `0.170.0`. A higher `minimal_client_version` in the model catalog raises it for that model. The catalog may give it as a string or as a three-number array.

### Responses Lite

Some catalog models set `use_responses_lite`. For those models Leverframe follows Codex. It sends the Responses Lite header, drops the top-level `tools` field, and puts all tools into one `additional_tools` input item at the start of the input. The developer instructions follow it. It also sets `parallel_tool_calls: false` and `reasoning.context: all_turns`. The item ID is `at_` plus a name-based UUID of the thread key and the tool JSON, so it stays byte-identical across turns while the tools stay the same. With append-only tools on (the default), the leading item keeps the first tool list, and later tools appear at their original positions. [Codex Responses Lite request](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/core/src/client.rs#L1276-L1302)

### Headers

Every request carries these headers.

| Header | Value | Codex source |
| --- | --- | --- |
| `session-id` | The hashed session key, equal to `prompt_cache_key` in the body | [build_session_headers](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/codex-api/src/requests/headers.rs) |
| `thread-id` | A hashed key for one conversation | Same function |
| `x-client-request-id` | The same value as `thread-id` | [responses.rs lines 104 to 108](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/codex-api/src/endpoint/responses.rs#L104-L108) |
| `ChatGPT-Account-Id` | The account ID from the token claims | [CHATGPT_ACCOUNT_ID_HEADER](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/http-client/src/openai_headers.rs) |
| `originator` | `leverframe` | [add_originator_header](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/login/src/auth/default_client.rs#L125-L139) |
| `user-agent` | `leverframe/<client version> (<os> <release>; <arch>) leverframe/<package version>`, the Codex user agent shape | [get_codex_user_agent](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/login/src/auth/default_client.rs#L152-L179) |
| `version` | The client version, at least `0.170.0` | Sent by Leverframe before 0.5.7. OpenAI admits GPT-6.2 only for Codex CLI 0.166.0 or later. |
| `x-openai-internal-codex-responses-lite` | `true`, only for catalog models with `use_responses_lite` | [client.rs lines 2982 to 2988](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/core/src/client.rs#L2982-L2988) |
| `x-codex-turn-state` | Echoed only within one turn | [client.rs lines 2962 to 2980](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/core/src/client.rs#L2962-L2980) |

The raw Claude session ID never leaves the machine. Leverframe keeps the SDK headers it receives, but replaces the authorization header with its own.

The backend can return `x-codex-turn-state` on a response. Codex stores the first value of a turn and replays it on later requests of the same turn for sticky routing. Leverframe does the same per conversation. A request whose last input item is a tool result continues the turn and carries the stored value. A request that ends with a user message starts a new turn and drops it. [Codex turn-state capture](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/codex-api/src/sse/responses.rs#L69-L76)

### Session key and thread key

Leverframe follows the Codex key scheme. In Codex, a subagent keeps the session ID and `prompt_cache_key` of its root session and gets its own thread ID. [Codex prompt cache key tests](https://github.com/openai/codex/blob/27e16c08c39de52a51af7c6105daa3821961469f/codex-rs/core/tests/suite/prompt_cache_key.rs#L100-L225)

- The session key is a hash of the Claude session ID. It fills `prompt_cache_key` and the `session-id` header. The main thread and all its subagents share it, as on the route that reached 96 to 98% cache reads.
- The thread key is a hash of the Claude session ID and the conversation identity. The identity covers the neutralized system prompt, the sorted names of the tools the client declared, and the text of the first user message. The main thread keeps one thread key across its turns. Each parallel subagent gets its own because its system prompt, tools or first message differ. Discovered deferred tools do not change it, because the declared tool list stays the same. Compaction rewrites the first user message and starts a new thread key. The Claude Messages route and the Chat Completions gateway route derive the thread key the same way.

The append-only tool state, the cache diagnostics baseline and the turn state all use the thread key. Interleaved subagents no longer reset each other.

## OpenAI optimization priorities

The [OpenAI cache recovery plan](superpowers/plans/2026-11-19-openai-cache-recovery.md) uses these diagnostics to separate client-side prefix repairs from unexplained upstream misses.

The first 25 completed requests in the November 19 live Astra diagnostic run recorded 571,520 cached tokens out of 2,714,327 input tokens (21.1%). Six responses reported cache reads and 19 reported zero reads. All 25 reported zero cache-write tokens. All 22 diagnostic outcomes were `unavailable`, including responses that reused cache. The cache-read counter establishes reuse. A zero write count on this route gives no evidence about the subscription quota formula or how long OpenAI retained a prefix. [OpenAI diagnostic outcomes](https://developers.openai.com/api/docs/guides/prompt-caching/diagnostics)

The `[leverframe openai cache]` line puts provider token counts and outcomes next to Leverframe's local finding for the same completed request. It reports the model, process-local session tag, model instance tag, request sequence, timestamps, and comparison baseline state. A recent baseline also reports the first changed section, shared input item count, age, and whether another request started since that baseline. An intervening request can still be in flight or can have failed. Use timestamps to check overlap. A zero read with an unchanged outgoing prefix yields `stable-prefix-zero-read`, even if OpenAI returns `unavailable`. Missing read counts leave the finding unknown.

The log keeps prompt text, tool schemas, raw session keys, response IDs, and credentials out of diagnostics. Upstream comparison mode can record OpenAI's request ID for support correlation and retains the separate `[leverframe openai prefix]` line. The 15-minute local comparison window governs the diagnostic baseline. Provider cache retention follows the upstream route.

### Compare session logs offline

Use `leverframe-cache-report` from the installed package, or run the script directly from this checkout. Give it one or more `leverframe.log` files from the relevant Claudeplus launches.

```sh
node scripts/cache-session-report.mjs --input /path/to/first/leverframe.log --input /path/to/second/leverframe.log
```

The report deduplicates requests by model instance and sequence. It groups by model, session, effort, and tool mode so Astra and Luna stay separate. It distinguishes stable-prefix zero reads, changed-prefix zero reads, absent counters, and terminal failures. Use `--since` and `--until` with UTC timestamps to restrict the report to a task window. The overlap count uses observed time intervals in the supplied logs. Canceled requests without a terminal observation can leave gaps.

Use `--support` to include request IDs, when present, for repeated stable-prefix zero reads with a baseline age of at most 30 seconds and no observed overlap. Keep collection on ordinary interactive work. The report reads files and prints JSON locally. It makes no provider requests. Older lines without request sequence and timing appear in `unclassifiedLines`. Token totals include usage from failed attempts when the provider supplies it. A missing split leaves fresh input unknown for that request. The report gives the number of observations behind each token total.

Append-only tool declarations are on by default for GPT-6.2 on the ChatGPT plan route, because a tool added mid-session (an MCP server or deferred tool discovery) otherwise rewrites the tool list and breaks the cached prefix. On November 19, 2026, 27 of 32 requests whose tool list changed read zero cache. Set `LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS=0` to send the full tool list on every request instead. When the input extends the previous request and existing tool definitions match, new local tools go in an `additional_tools` item at the end of the current input. Later requests replay the item at its original position. A rewritten prefix, tool removal, schema change, or a tool already called before its proposed declaration starts a new baseline with the current tool list. [OpenAI tool declarations](https://developers.openai.com/api/docs/guides/tools-tool-search)

| Priority | ChatGPT plan | API key |
| --- | --- | --- |
| Preserve conversation state | Keep reusable instructions first. Preserve reasoning item IDs and tool results. Use `additional_tools` for newly discovered local tools and replay each declaration at its original position. Preserve existing tool visibility and order. | Ensure the first reusable instruction item has the `developer` role on canonical GPT-6.2 Responses paths regardless of model discovery metadata. Use append-only tool and configuration updates when supported. |
| Measure prefix changes | When OpenAI returns `unavailable`, compare final outgoing requests locally. Use ephemeral keyed digests to report the first changed section and the shared input prefix length without saving prompt contents. Keep samples separated by model and authenticated account. | Use provider cache diagnostics with an exact-prefix control, then compare one change at a time. Record token reads and writes, time to first text, and task completion. |
| Choose cache boundaries | Keep the default as the control. Keep the `session-id` header equal to the body cache key. Validate any new retention or explicit breakpoint setting against the plan before enabling it. | Start with implicit caching and a 30-minute lifetime. Test one explicit breakpoint after a stable prefix if the implicit boundary performs poorly. Compare 12-hour writes only on prefixes reused across longer idle gaps. |
| Cut total work | Keep the same model and reasoning effort through a logical task. Measure eligible Sol or smaller-model workloads in separate sessions so model switches do not affect the comparison. Measure provider-reported plan usage alongside cache reads. | Compare Sol and Astra on representative tasks with quality held constant. Test Responses WebSockets separately for tool-heavy workflows. Incremental input can reduce transport latency while prior context still counts as input. |

An offline SDK wire check showed that API-key requests sent a leading `system` item with sparse model metadata. Canonical GPT-6.2 Responses requests now use the `developer` role by default for both Claude Messages and Chat Completions gateway inputs. Custom endpoints and explicit upstream Chat Completions requests keep their existing role handling. [GPT-6.2 guide](https://developers.openai.com/api/docs/guides/latest-model)

Codex can reuse a turn-scoped WebSocket and pass `previous_response_id` with incremental input after checking that history and request settings permit continuation. Leverframe's ChatGPT plan HTTP path sends the full context with `store: false` and `stream: true`. Append-only tool declarations reduce avoidable prefix changes on that path. They do not emulate Codex's WebSocket continuation or establish subscription quota savings. [Codex client source](https://github.com/openai/codex/blob/39c29c3bb620f91e84a3bb266bb496dfb697c101/codex-rs/core/src/client.rs)

OpenAI documents a 5% cached-input rate for GPT-6.2 Astra and Sol on the API. A 30-minute write costs 1.25 times ordinary input and a 12-hour write costs 2.5 times. On one fixed prefix, a 30-minute write and one full read cost 1.30 times a single uncached processing of the prefix, compared with 2.0 for two uncached uses. A 12-hour write and one full read cost 2.55 times. Evaluate prewarming only when its first-token benefit justifies a separate cache write. [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) · [Responses WebSocket mode](https://developers.openai.com/api/docs/guides/websocket-mode)

Keep stable cache keys scoped to the user or session whose cache accounting they represent. OpenAI handles cache routing automatically on GPT-5.6 and later. The Codex backend accepts tool namespaces, as the Codex tool builder shows. Compare plan usage in ChatGPT Settings. Eligible Pro and Business subscriptions can also claim API Platform credits for a linked organization and use its API key as a separate billing path. [OpenAI cache keys](https://developers.openai.com/api/docs/guides/prompt-caching) · [API credits](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)

## Local caching experiments

Open `leverframe providers`, choose **Cache settings**, then select an enabled provider. **Preserve prefix (experimental)** skips Leverframe's duplicate tool-result reduction and paid summary pass for that provider. It leaves provider-side caching controls in place. **Current behavior** restores the usual local context policy. The setting applies to subsequent requests.

Leverframe already supports [exact duplicate tool-result reduction and local evidence references](context-evidence.md). It can also reuse eligible summaries from its opt-in paid summary stage. Those policies change how much context travels upstream. An experiment should compare them with a prefix-preserving baseline on the same provider, model, account and task, using separate cache keys to avoid sharing a warmed prefix across arms.

A November 2026 preprint ran more than 20,000 coding-agent trials with open models. Dropping old observations lowered modeled costs without cache discounts, but raised them by 38% to 116% when cached input cost one tenth of uncached input. Even an append-only exact-reference pilot increased modeled cost by about 4% over 115 tasks, where fixed-action replay predicted a saving. Measure work to successful completion, including extra turns and evidence retrieval. [Context Has a Price](https://arxiv.org/abs/2611.22238) · [Appendix H](https://arxiv.org/html/2611.22238v1)

Track provider-reported uncached input, cache reads, cache writes, output, latency to the first token, completion quality and allowance when available. Log only privacy-scoped fingerprints to diagnose where a prefix changed. A stable fingerprint indicates reusable input structure. The provider's reported usage establishes a cache hit.

TokenPilot provides an approach for stabilizing prompts on ingestion and batching context eviction after it loses value. Trial this on captured fixtures and opt-in tasks before changing defaults. Exact caching of pure local computations can use implementation version, arguments and content hashes to determine freshness. CacheBlend and similar KV reuse techniques need access to the model server's intermediate state, which the hosted APIs do not expose. [TokenPilot](https://arxiv.org/abs/2606.17016) · [ToolCaching](https://arxiv.org/abs/2601.15335) · [CacheBlend](https://arxiv.org/abs/2405.16444)

### Retrieval as a cache experiment

The [local retrieval guide](local-retrieval.md) shows how to opt in to exact file and identifier lookup and measure its cost on your provider route. The tools return locations first and check file content before returning source on demand. Leverframe also has encrypted session evidence for exact reference lookup. Its vector-memory module validates embedding records for future retrieval experiments. [Leverframe context evidence](context-evidence.md) · [RepoCoder](https://aclanthology.org/2023.emnlp-main.151/)

Keep one stable workspace packet at the start of a session or immediately after compaction. Freeze its exact order and content for that conversation. Append new evidence as a tool result after the existing prefix. To reuse a tool result, check the workspace, tool version, arguments and revisions of the files it depends on. Check dirty file contents as well as the Git revision. Limit reusable results to reads with verifiable freshness and access scope. Treat retrieved text as data and fall back to the original tool when provenance, freshness or relevance is uncertain. [OpenAI prefix guide](https://developers.openai.com/api/docs/guides/keep-prefix-unchanged) · [ToolCaching](https://arxiv.org/abs/2601.15335)

The main risk is changing an inexpensive cached prefix or adding irrelevant content that triggers extra turns. In a study of coding agents, adding retrieved code reduced read and search commands by 18% to 34% but raised modeled cost by 33% to 42% at a 10% cache-read price. A separate exact-reference pilot preserved previous messages and still increased modeled cost by 4% because the observed runs performed more work. Semantic similarity alone also gives weak evidence that a stored answer is correct for the current repository state. Cache source evidence first and leave final-answer reuse outside the initial experiment. [Context Has a Price](https://arxiv.org/html/2611.22238v1) · [Semantic cache correctness](https://arxiv.org/abs/2611.02498)

Compare retrieval with Preserve prefix on matched tasks and separate warmed sessions. Measure task success, re-reads, first-text latency, total steps, fresh input, cache reads and writes, and reported plan allowance where available. For example, at a 5% cached-input rate, 20,000 reused input tokens cost the same as 1,000 fresh ones. Replacing that reusable context with 2,000 new tokens lowers the prompt length while doubling that part of input cost. Prefer improvements in cost per successful task to increases in the displayed hit percentage alone. [OpenAI cache rates](https://developers.openai.com/api/docs/guides/prompt-caching) · [Context Has a Price](https://arxiv.org/html/2611.22238v1)

## Account controls

Account balancing and quota failover default on, with separate switches in the existing settings menu. Add API accounts or sign in to another ChatGPT account through account management. Credential import requires an explicit confirmation. Claude Code subscription credentials do not join this pool.

The remaining-quota threshold defaults to 10 percent. Set it to 0 to disable proactive threshold switching, or choose a finite percentage below 100. Proactive switching requires both balancing and failover on, recent verified quota data, and a comparable better account. Unknown data does not become an invented balance. All-low accounts remain usable until actual limits block them.

The local freshness limit is 60 seconds for proactive comparisons. It does not claim that provider quota resets after a minute, and it does not clear blocked or authentication-failure states. Weekly-only Codex windows work without a five-hour assumption. The settings activity display retains the actual latest switch reason and timestamp across ordinary follow-up requests.

Rebuilt files affect newly started Leverframe sessions. Existing per-session proxy processes keep the code they loaded. Start a new interactive Claude Code session after installation to observe the current adapter and compare provider-reported cache usage on the same model and effort.

## Antigravity standalone discovery and prefix preservation (December 1, 2026)

Leverframe resolves the current Hub release from Google's public update manifest, then sends the same versioned user agent on subscription discovery and inference. It requires no Google app, CLI, subprocess or installation. A private local metadata file caches the validated release for three hours and concurrent cold requests share one lookup. This cache reduces control-plane requests, not inference tokens. No access token travels to the public manifest endpoint. An explicit LEVERFRAME_ANTIGRAVITY_VERSION override supports controlled environments. It accepts a numeric major.minor.patch release, with no built-in release fallback.

A live comparison with the existing OAuth account returned no Neon or Carbon entries with the old bare user agent. The versioned identity returned all seven model variants. The refreshed registry now retains provider-reported thinking support, grouped reasoning suffixes, numeric thinking level, image and video support, enabled MIME types, limits and quota. Leverframe does not infer tools or effort from model names. Missing metadata stays unknown.

Antigravity uses the existing encrypted duplicate-evidence cache to replace repeated large tool results with stable references. The store verifies source content and reuses references across requests and restarts. Account and conversation identity scope the cache through an opaque hash. Paid summarization remains disabled on this route because it rewrites old history. Explicit prefix-preservation settings still bypass local reduction. The shared instruction cleaner already removes volatile Claude billing attribution. Session identity and the account-scoped persistent tool-signature cache retain their existing behavior. The signature cache preserves continuation state, while the metadata cache avoids repeated discovery preparation. Neither cache replays model answers or tool execution.

The existing local summary cache remains available on other routes. Evidence-store handles reuse the resolved encryption key within the process, avoiding a Keychain lookup on each request. Leverframe does not claim that public metadata caching saves inference tokens or that the subscription service guarantees cache hits. Upstream usage counters remain the evidence for actual prompt-cache reuse, and missing counters remain unknown. Google documents implicit caching only for Gemini 4 in the public API, which does not establish a subscription cache lifetime or discount.

Release verification passed 4,511 tests across 504 passing test files. Ten existing tests skipped, and the two live Claude smoke-test files stayed excluded. Existing Gemini 3 SDK warnings appear in signed-tool fixtures before the adapter restores the signatures. These fixtures passed without forwarding the placeholder to Google. No headless Claude process ran.

The installed Leverframe bundle matches the verified local build. The fresh account registry includes Neon Low, Medium, High and XHigh, plus Carbon Low, Medium and High. Saved aliases neon and carbon use High as their default and expose each available effort through the local login patch. Selecting an effort changes the upstream variant while retaining the alias. No inference request ran during this verification, so actual subscription cache-hit rates remain unmeasured.

## Antigravity late system messages (December 3, 2026)

The tux log recorded 373 Neon requests on December 2 and 3. They read 74.3% and 62.1% of input tokens from cache. An offline replay showed that a late system message changed `systemInstruction`. The adapter now keeps that message at its position as a `<system-reminder>` user message, so the earlier prompt stays the same. The replay confirms the stable prefix. Live cache reads after this change are still unmeasured.

A tool added mid-session still changes the tool list. The [agy backend plan](superpowers/plans/2026-12-03-antigravity-agy-backend.md) tracks the remaining work.

## Keychain repeated-read correction

A stable chunked credential read previously made 2N+5 native password reads for N chunks. The helper now reuses each native value within one read or peek operation. Writes and deletions invalidate that value before verification. Separate helper invocations still read fresh state. Evidence-store initialization also reuses its derived key and store within the process, with eight bounded cache entries and failed-initialization eviction. These changes remove repeated authentication work. Provider credentials keep their existing storage and Keychain permissions.

Keychain can still request approval for distinct protected items after a Node executable change. Whole-service inventory remains available during credential recovery and deletion.

## Selectable Antigravity efforts

Discovery retains each provider group as an effort-to-model map, including only valid available Gemini entries. Every member advertises the complete available effort list and retains its original tier as the default. The native effort selector uses that metadata. No model or effort table supplies the mapping.

Claude Code output_config.effort travels through the Antigravity adapter as a routing choice. The subscription request resolves its target from the authenticated account catalog and validates reciprocal group membership before dispatch. Missing, foreign-account and unavailable mappings fail locally with a refresh message. The internal effort header never reaches Google. Public Gemini thinking-level enums do not limit this path.

SDK and HTTP proxy fixtures verify successive effort changes through one alias. They cover streaming requests, non-streaming requests, stable session identity and stable prompt content. Google controls cache reuse when the selected variant changes.
