# Antigravity implementation verification

## agy sign-in loss and Neon 502, 2026-12-05

Neon subagents on tux failed with "API Error: 502 Antigravity request failed." In session 5638c846, 7 of 26 launches failed up to 14:28 UTC, and 5 more failed between 16:01 and 16:11 UTC. Each failed agent made 12 requests in about 190 seconds. These were one first attempt and 11 Claude Code retries, and each request reached Leverframe and started its own `agy acp`. Every `agy` failed in about 100 ms with "Silent sign-in failed; session requests fail with auth_required" in its ACP log, before any model call.

tux keeps the agy sign-in in two places. An `agy` started from SSH uses the file `~/.gemini/antigravity-cli/antigravity-oauth-token`, and the Leverframe proxy runs under claudeplus from SSH. A desktop `agy` uses KWallet. A desktop `agy` had run since 2026-12-04 20:06 CET on the replaced 1.5.24 binary. Its hourly token refresh wrote KWallet and deleted the token file. Google's issue tracker reports the same bug as issue #1798, and agy 1.5.25 lists the fix in its changelog. The log check covered 285 `agy acp` starts after 2026-12-04 20:54 CET. All 205 starts after a desktop token write failed. All 80 starts after an SSH-side token write passed.

The owner stopped the old desktop `agy` on 2026-12-05. Leverframe now maps agy's documented JSON-RPC code -32000 to HTTP 403 with a sign-in message. A static read of the Claude Code 2.1.332 retry check showed three things. It retries a plain 401. Some OAuth checks retry a 401 before the check reads `x-should-retry`. It retries a 403 only when the message contains "OAuth token has been revoked". The account pool also acts only on 401, so a 403 leaves the agy account open. Leverframe pins no agy version or binary path.

## agy subagent 429 investigation, 2026-12-04

Every Neon High subagent turn through the agy provider on tux failed. `agy` got HTTP 429 RESOURCE_EXHAUSTED from Google on its first call, retried eight times over about 150 seconds, and failed the turn. Leverframe then stored a rate limit without a reset time for the single `default` account. Claude Code retries in the next 60 seconds got "Account pool exhausted. Attempted: none" and never reached `agy`. `agy usage` showed 100 % of the weekly and five-hour Gemini limits left, and direct `agy` sessions had no 429.

An A/B run with plain `agy acp`, the prompt "hi" and Neon High isolated the cause. A session without a system prompt append passed. An append of "Answer briefly." passed. An append of 31,800 neutral characters passed. The exact 83,000-character user message of a failing turn passed as a prompt. An append that held only the stock harness sentence about `<pasted_content>` failed with 429 on the first call. This is the same sentence the OAuth path rewrites since 2026-12-02, and the agy path passed it unchanged through `_meta.antigravity.systemPrompt.append`. The fix applies the same rewrite to the agy instructions. After a fresh agy sign-in on tux, a live Neon subagent turn passed with the fix.

A second Neon subagent then failed with "Account pool exhausted" in about 20 ms. The 429 era left a `rate_limited` block without a reset time on the single `default` account. The first subagent turn became the recovery probe, and an open probe makes the pool refuse every other request on that account. That turn ran 531 seconds and ended with HTTP 200. Its probe reservation had expired after five minutes, so `confirmRecovery` found no reservation and the block stayed. Two fixes followed. `reserveAccount` returns the probe record, and `confirmRecovery` uses it when the reservation expired, with the same generation and observation-time checks. The agy route also stores no block for a 429 without a reset time.

Backend review left one known follow-up. `releaseReservation` counts a probe failure against the block stored under the probed key. It does not check that the probe tested that block. Picture probe A1 that outlives its reservation, then probe A3 on the same block. A1 succeeds late, and a normal request records a new block. A3 then ends without a classified failure. The new block gets one extra failure, and its first recovery wait grows from 60 to 120 seconds. No wrong unblocking follows from it.

## Subagent 429 investigation, 2026-12-02

Small diagnostic requests passed while the actual Neon subagent request still failed. The captured request contained 256 tools, both harness and hook instructions, user context, High effort and a 128,000-token output limit. Replaying it reproduced Google's HTTP 429 with RESOURCE_EXHAUSTED. Low effort, a 512-token output limit, removing tools, combining system parts and JSON markup escaping did not resolve the rejection.

A controlled instruction comparison isolated a stock harness sentence about external pasted material. Rephrasing that description changed the complete request to HTTP 200. The protective rule, marker, subsequent instruction checks, ADW content, tools and user context remain present. No tool ran during the diagnostic replay. Small-request recovery alone did not establish that the subagents could run.

The production fix completed a live streaming turn using the captured subagent request through the OAuth account scheduler. Neon High returned eight tool calls with HTTP 200. No tool executed. Google reported 92,750 input tokens, including 90,701 cached tokens, and 2,057 output tokens. Eight deterministic regressions cover SDK streaming and generation, preserved quoted data and policy text, unchanged inputs and idempotence. Production review found no issues. The original interactive teammate workflow still needs a retry with the updated runtime.

## Neon teammate failure, 2026-12-02

Live Neon Low requests returned HTTP 200 on Mac and tux. Streaming also returned HTTP 200. A request using the failing teammate's 255 tool definitions reproduced HTTP 400, INVALID_ARGUMENT. Google identified numeric enum values under function declarations as invalid values for its string enum field.

A controlled wire change moved tool schemas from `parameters` to `parametersJsonSchema`, retaining numeric values. The same tool set then returned HTTP 200 with both 512 and 128,000 output-token limits. The experiment used a short diagnostic prompt and did not execute teammate tools. These results identify a tool-schema serialization failure, rather than a model alias, effort, authentication or quota failure. The original failed teammate request selected High. Low reproduces the same schema rejection.

The production envelope now uses the JSON Schema field for direct function declarations. A fresh live test of that code returned HTTP 200 on tux with Neon Low, streaming, all 255 tool definitions and the original output limit. The failing numeric enums belong to the Consensus search tool's `sjr_min` and `sjr_max` fields. Seventeen regression cases cover both SDK modes, enum value types, nullable arguments, input preservation and existing JSON Schema fields. The conversion restores OpenAPI nullable markers as explicit JSON Schema null alternatives. It leaves literal default, example and enum data intact. The diagnostic request returned OK without executing tools. It does not establish that the full teammate task or every tool continuation succeeds.

## SSH callback entry, 2026-12-01

Manual OAuth fixtures cover the original redirect URI and PKCE exchange, state checks, duplicate parameters, foreign callback addresses, denial, cancellation and timeout. An occupied callback port does not prevent manual sign-in. Terminal checks confirm hidden input and normal terminal restoration after timeout. Production review found no issues. These checks use fixture credentials without live Google authorization or inference. Tux still needs interactive Google approval before its account catalog and aliases can complete.

The main checkout now contains the subscription adapter from
`feat/antigravity-subscription`. Interactive backend evidence remains open.

| Requirement | Deterministic evidence |
| --- | --- |
| Browser login without a Google runtime | PKCE/state callback, token refresh, fixed origin, package checks |
| Account-owned Gemini picker | Catalog ownership persistence, account changes, model filtering, picker fixtures |
| Retain the harness | Local proxy and gateway fixtures preserve task instructions and tool history |
| Tool continuation | Scoped durable references, large signatures, restart, parallel signed and unsigned calls |
| Subscription routing | Envelope allowlists, API-key exclusion, no credit fields or alternate billing route |
| Quota and billing errors | One-attempt quota fixtures, bounded RetryInfo, consumption latch and explicit recovery |
| Streaming | Fragmented SSE, malformed and oversized frames, errors and cancellation fixtures |

Signature persistence lives at the Antigravity wire boundary. The adapter
restores call IDs and signatures before HTTP and records provider-observed
calls before SDK parsing. Missing or corrupt references fail locally.
Unsigned calls also receive durable references so SDK placeholders cannot
reach Google.

## Interactive release checks

- [x] Complete browser consent using this checkout's built CLI. Login and account catalog refresh succeeded on 2026-10-31.
- [x] Verify account models, patch the harness, and run interactive text inference. The user confirmed success on 2026-10-31 after the system-message ordering fix.
- [ ] Run an interactive tool call and continuation.
- [ ] Resume after restart and verify tool continuation.
- [ ] Confirm a revoked account requires login and stale account models cannot execute.
- [ ] If allowance is already exhausted, confirm an omitted-credit request rejects and credit balance stays unchanged. Record overage settings and concurrent sessions. Do not enable credits or drain allowance for this check.

The user completed live login and model discovery after implementation.
The user confirmed live text inference works. Tool inference verification remains open.
The first interactive text request failed because the Google serializer
rejects system messages after conversation messages. The Antigravity
model wrapper now moves all system entries to the beginning, preserving
instruction order and conversation content. Streaming and non-streaming
regressions reproduce the exact failure without the fix and pass with it.
The proxy-route fixture passes too, and the user confirmed that the rebuilt
interactive session works.
Local fixtures cannot establish backend billing for every subscription or
account setting. Leverframe makes no zero-overage guarantee.

## Tooling limits

The original workstream verified the package directly after the
`pnpm check:package` wrapper encountered npm `EALLOWSCRIPTS`, preserving
the package manager configuration. Both checks pass in the main checkout.

Final checks passed 215 tests across 26 explicit fixture files, type
checking, lint, build, direct package verification, and diff whitespace.
The package contains 12 files and no vendor agent runtime dependencies.

GitNexus reported 60 changed files, 1552 symbols, 145 affected processes,
and CRITICAL risk. Its output abbreviates symbol and flow listings even
after a larger limit. Earlier helper impacts included unresolved identities
and unrelated callers. Graph completeness remains unresolved. Source
checks and the independent review supplement that evidence.

The original workstream left commits pending because the pre-commit hook invokes
Caliber's model-backed documentation refresh. Implementation kept hooks
intact and avoided unrequested model calls. Original checkout changes
remain outside this worktree.

Main integration preserves the newer account pools, native Anthropic caching,
and ChatGPT session headers. Provider menus include Antigravity browser login,
and OAuth help lists all implemented sign-in providers.

The 2026-11-02 main integration passed 2792 tests across 335 files, plus
type checking, lint, build, package verification, and whitespace checks.
The run excluded live Claude suites and native-binary execution tests.
The installed CLI displayed Antigravity in its provider-add menu.
