# Claude launch and subscription transport contracts

## Context and tool search

`src/env.ts` clears inherited `CLAUDE_CODE_MAX_CONTEXT_TOKENS` before applying a confirmed positive, finite context limit. Catalog launches omit this override so a later `/model` switch can use its own selected limit. Direct endpoint launches pass their selected window. Missing metadata stays unknown.

The `[1m]` suffix is a Claude Code compatibility marker. `claudeCodeClientModelId` adds it only when a confirmed selected window reaches the protocol threshold. The marker does not supply model metadata and must not replace the account's reported context value.

A custom `ANTHROPIC_BASE_URL` can disable native MCP tool search and cause Claude Code to load all tools on every turn. `applyClaudeCodeThirdPartyCompat` enables tool search and retains the full system prompt. Request translation preserves tool-search tools, includes deferred tools only when a reference requires them, and retains ordinary tools. `src/tool-search.ts` owns that selection policy.

## OAuth refresh concurrency

`src/env.ts` shares an in-flight refresh for the same account and rejected access token. It also acquires the account credential mutation file lock, rereads the keyring, and checks that the stored credential has not changed before writing a replacement. This protects refresh-token rotation across concurrent requests and processes.

If credentials change concurrently, the refresh operation retries within its limit and refuses to return a token the provider already rejected. Each completed or failed refresh removes the in-flight entry, allowing a later request to try again. The account file lock lives in `src/registry/lock.ts`.

## Transient authentication outages

An HTTP 401 that wraps an upstream 5xx, rate limit, or too-many-concurrent-requests error does not prove that a credential is invalid. OpenAI OAuth transport retries only the client's existing request, at most twice, with exponential backoff and jitter. It preserves the serialized body, headers, neutral instructions, and prompt cache key. A genuine credential rejection returns immediately without a retry.

If the transient failure remains, the account receives a finite 30-second block rather than a permanent authentication failure. Expiry only makes a later real client request eligible. Leverframe sends no synthetic recovery, test, probe, or keep-warm inference requests.

`tests/account-pool-transient-auth.test.ts` and `tests/account-pool-transient-auth-retry.test.ts` cover temporary blocks and exact replay. They also verify that genuine credential rejection stops immediately.

## ChatGPT plan HTTP transport

The ChatGPT plan sends Responses requests to `https://chatgpt.com/backend-api/codex/responses` over plain HTTP streaming. The WebSocket transport left in 0.5.7 and stays out. Each request carries the full input with `store: false`. It never carries `previous_response_id`.

`src/openai-chatgpt-plan-headers.ts` builds the request headers. It keeps the SDK headers, replaces authorization with the plan token, and sets `session-id`, `thread-id`, `x-client-request-id`, `ChatGPT-Account-Id` and `originator`. It stores the first `x-codex-turn-state` value of a turn per conversation and echoes it while the request continues that turn after a tool result. See [backend caching](backend-caching.md#chatgpt-plan-route-and-cache-affinity) for the values and the Codex sources.

## Connection capacity notices

The adapter allows 64 active sockets and the proxy accepts at most 256 clients. A fixed, payload-free stderr notice reports requests queued behind the adapter limit. Another reports sockets rejected by the proxy's `drop` event. Each server or agent emits its notice at most once per 30 seconds, without retaining request or client data.

`tests/http-proxy-capacity-notices.test.ts` covers burst suppression and private-value exclusion.

## Provider completion validation

The adapters reject empty completions even when the provider reports output-token usage. Failed or missing terminal events produce errors. A streaming reasoning signature preserves round-trip state without summary text, and meaningful partial output retains `max_tokens` when the provider stops at its output limit.

Empty upstream completions produce HTTP 502. The proxy's existing retry cap applies only before the adapter emits response content or a tool call. Confirmed context overflow produces non-retryable HTTP 400. Context comparisons add cache reads and writes to uncached input. Missing or unconfirmed route limits remain unknown.

Completion diagnostics record normalized and raw finish reasons separately, along with total input, uncached input, cached input, and output tokens. Neither response text nor encrypted reasoning enters these records. Raw response identifiers also stay out.
