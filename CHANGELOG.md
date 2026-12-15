# Changelog

<!-- markdownlint-configure-file {"MD024": {"siblings_only": true}} -->

This changelog records notable changes to Leverframe.

## [Unreleased]

## [0.5.15] - 2026-12-15

### Fixed

- Saved ChatGPT favorites such as `gpt-5.6-sol` keep their aliases when the live catalog hides them from the picker but still reports API support. Other hidden models stay out of the list.

## [0.5.14] - 2026-12-15

### Fixed

- The claudeplus launcher removes the private settings file when the session ends or the client fails to start. Session logs remain available.
- The launcher rejects settings where `env` is not a JSON object with string values.
- The installation example now selects the current release.
- If ChatGPT rejects a token with HTTP 401 during model discovery, Leverframe requests a new token for that account and retries once.
- A Google Antigravity CLI (agy) turn without an agy sign-in now fails at once with HTTP 403 and the message "The Antigravity CLI is not signed in on this host. Sign in to it there, then retry." Before, it failed with a retryable HTTP 502 "Antigravity request failed.", so Claude Code retried it 11 times for about three minutes. Leverframe detects the case by the JSON-RPC code -32000 that the agy ACP documentation defines for "Authentication required". It names no agy version. The status is 403 and not 401, because Claude Code retries every 401 and the account pool would block the agy account on a 401.

## [0.5.13] - 2026-12-05

### Added

- The provider menu offers Google Antigravity CLI (agy). Leverframe reads models and effort levels from the installed `agy`, and the scheduled refresh keeps them current. `agy` keeps the Google sign-in and runs its own tools with all permissions. Claude Code hooks and file checkpoints do not see those tool calls.
- Google Antigravity CLI (agy) resumes its saved session after Leverframe closed `agy`, so earlier images and tool results stay in the history. The main conversation keeps `agy` running for 15 idle minutes. A subagent closes it right after its turn. A rebuilt history keeps earlier images as images.
- A turn of Google Antigravity CLI (agy) that ends on a quota notice fails with HTTP 429 and the reset time. A notice before more work shows as a thinking line, not as answer text.
- `upstream_error` entries in `inference-requests.jsonl` include `retryAfterMs` and `resetAt` when the provider names a reset time, such as a used-up Antigravity quota.

### Fixed

- Google Antigravity CLI (agy) subagents no longer fail with HTTP 429 and "Account pool exhausted. Attempted: none". Leverframe passed Claude Code's instructions to `agy` with the stock sentence about `<pasted_content>`, and Google rejected every turn that carried it. The agy path now rewrites that sentence with the same wording the OAuth path uses since 0.5.12.
- Google Antigravity CLI (agy) runs parallel subagents again. A 429 without a reset time no longer blocks the single agy account, because `agy` already retries it for about 150 seconds. Claude Code still receives the 429.
- A successful turn now clears an account pool block even when the turn outlasts its five-minute recovery reservation. Before, the block stayed, every later request became a recovery probe, and the pool refused parallel requests.
- Google Antigravity CLI (agy) models carry the context window that `agy` reports. Gemini 4 models report 1,048,576 tokens and Claude Opus 5.5 reports 1,000,000. Claude Code no longer falls back to its default window for them. Refresh the provider once to load the windows.
- Leverframe switches an `agy` session that starts in Auto or Plan mode to the default mode. Turbo permissions then stay in force, and no reviewer agent spends tokens.
- Antigravity keeps a system message that arrives mid-conversation at its position as a marked reminder. It no longer moves to the front, where it changed the cached start of the prompt.

## [0.5.12] - 2026-12-02

### Fixed

- Antigravity adapts a stock harness sentence that caused Google to return HTTP 429 for subagent requests. The equivalent wording preserves the external-content instruction rule, ADW guidance and surrounding context. User messages, tool data and quoted examples remain intact.

## [0.5.11] - 2026-12-02

### Fixed

- Antigravity sends function parameter schemas through Google's JSON Schema field. Numeric and boolean enum values keep their types and no longer cause HTTP 400 when Claude Code includes MCP tools. Nullable arguments retain explicit null alternatives.

## [0.5.10] - 2026-12-01

### Fixed

- Antigravity sign-in over SSH accepts the complete browser callback URL through hidden terminal input. It checks the callback address and state and retains PKCE without requiring a remote callback listener.
- Antigravity browser sign-in shows browser instructions instead of device-code instructions. SSH input supports cancellation and the login timeout.

## [0.5.9] - 2026-12-01

### Added

- Antigravity discovers current Google model groups and selectable efforts through subscription OAuth, without a Google app or CLI. Client releases come from Google service metadata, with a bounded local cache.
- Antigravity aliases retain their identity while Claude Code effort selections route to the matching account-discovered model variant. Available efforts and target IDs come from provider metadata.

### Fixed

- Antigravity retains model limits, media capabilities, MIME types and reasoning metadata through catalog materialization and the login patch.
- Encrypted duplicate-evidence caching preserves stable references across Antigravity requests and isolates accounts and conversations.
- Credential reads avoid duplicate native Keychain lookups within one operation. Evidence-store initialization reuses its resolved key within the process.
- Cancelling one caller no longer cancels another caller sharing a client-release lookup.

### Changed

- The ChatGPT plan uses the Codex device sign-in and the Codex backend at `https://chatgpt.com/backend-api/codex` again. Requests use plain HTTP streaming. The provider ID `openai-chatgpt-plan` and the model aliases stay the same.
- Every ChatGPT plan request sends the hashed session key as `session-id`, a hashed per-conversation `thread-id` and `x-client-request-id`, the `ChatGPT-Account-Id` from the token, and `originator: leverframe`. Within one turn, Leverframe echoes the `x-codex-turn-state` value the backend returns. This restores the cache affinity of the route that read 96 to 98% of input from cache before 0.5.7.
- Append-only tool declarations, cache diagnostics and turn state now track each Claude Code conversation separately, so parallel subagents no longer reset each other.
- ChatGPT plan requests identify as Codex client version 0.170.0 or the higher catalog minimum, through `version` and a Codex-shaped `user-agent`. Model discovery sends the same `client_version`. OpenAI admits GPT-6.2 only for Codex CLI 0.166.0 or later.
- Catalog models with `use_responses_lite` get the Responses Lite header and send their tools in a byte-stable leading `additional_tools` input item, as Codex does.
- Append-only tool declarations are now the default on GPT-6.2 ChatGPT plan requests. A tool added mid-session goes into an `additional_tools` item at the end of the input instead of rewriting the tool list, which broke the cached prefix (27 of 32 tool-list changes read zero cache on November 19). Set `LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS=0` to turn it off.
- ChatGPT plan requests retry an HTTP 401 that wraps an upstream 5xx or rate limit, at most twice, with the same body.

### Removed

- The 0.5.7 Sign in with ChatGPT flow, its host ID file and its app registration. Credentials from that flow no longer resolve. Run `leverframe providers auth openai-chatgpt-plan` to sign in again.

## [0.5.8] - 2026-11-19

### Added

- Providers has a per-provider Cache settings menu with an opt-in Preserve prefix mode for comparing provider cache reuse against local context reduction.
- ChatGPT Plan backends log local prefix comparisons and provider cache counts by default. Set `LEVERFRAME_OPENAI_CACHE_DIAGNOSTICS=1` to request OpenAI comparisons on GPT-6.2. Set `LEVERFRAME_OPENAI_APPEND_ONLY_TOOLS=1` to try keeping new local tool declarations in conversation history.
- The `leverframe-cache-report` command compares local session logs by model, effort, tool mode, and observed overlap. It can produce redacted support samples for repeated misses.
- Optional workspace retrieval finds tracked file and identifier locations and reads short, version-checked source ranges through MCP. The offline evaluator compares cost per resolved task against Preserve prefix. See [local retrieval](docs/local-retrieval.md).

### Fixed

#### Startup and request handling

- Startup refreshes up to three providers at once while keeping model discovery fresh and preserving registry result order.
- ChatGPT plan requests send Claude Code function schemas in OpenAI's best-effort mode. This avoids strict schema compilation errors with constraints such as `uniqueItems`.
- GPT-6.2 ChatGPT plan requests put reusable instructions at the start of the input so OpenAI can cache them.
- Ordinary proxy and gateway startup skip the execution history scan used for debug reporting.
- GPT-6.2 ChatGPT plan requests keep local tool ordering stable. OpenAI reasoning replay keeps the original reasoning item ID, and SDK usage preserves missing cache reads as unknown.
- ChatGPT Plan streams fail if the connection ends before a terminal event.
- Workspace retrieval checks that the opened file matches the file it inspected before opening.

#### Provider metadata and accounting

- Canonical OpenAI API-key GPT-6.2 Responses requests use developer messages for reusable instructions even when discovery omits reasoning metadata.
- Anthropic model discovery retains reported effort levels, and translated requests honor those levels. Canonical OpenAI API-key Astra and Sol use documented effort levels when the public catalog omits them.
- Anthropic models honor an explicit reasoning disable even when the catalog also lists effort levels.
- OpenCode Go Chat Completions records reported plan allowance and cache usage on the configured and newer official endpoints. Antigravity measured usage preserves the reported prompt total and distinguishes an omitted cache count from zero.

## [0.5.7] - 2026-11-19

### Changed

- ChatGPT plan usage now uses Sign in with ChatGPT and OpenAI's public Responses API. Leverframe removed the Codex device login, its credential import, and the Responses Lite WebSocket transport. Existing users can sign in with `leverframe providers auth openai-chatgpt-plan` and update favorites and aliases that point to `openai-oauth`.

## [0.5.6] - 2026-11-18

### Fixed

- Leverframe patches Claude Code 2.1.325, where the context-window lookup takes a third argument and the effort gate normalizes the model identity first. Older Claude Code builds keep their existing anchors. Replacement strings with `$` in a binding name stay intact, and patch errors in agent output mode reach stderr instead of disappearing.

## [0.5.5] - 2026-11-18

### Fixed

- Account pools can recover from quota, billing and authentication blocks using only real client requests, even before a provider-reported reset. Recovery uses per-observation backoff and single-flight reservations, prefers clear accounts, and reports the next upstream retry time.

## [0.5.4] - 2026-11-12

### Fixed

- Cached OpenAI OAuth and Anthropic models read the default fetch transport on every request, so a transport you set after caching takes effect. Explicit custom transports and Anthropic cache wrapping stay unchanged.

## [0.5.3] - 2026-11-12

### Added

- Experimental anonymous access to OpenCode Zen free chat models through a new `opencode-zen` provider. It needs no API key and no OpenCode installation, sends only the public placeholder credential, and names Leverframe as the client. Discovery never sends a configured key. OpenCode documents a restriction on free access from another client, and one anonymous test request returned HTTP 429, so successful inference remains unverified.
- Optional model routing, off by default. Enabling it adds an `auto` entry that delegates each job to a configured model by category, cost, and availability, with logged fallbacks. Live provider behavior and the interactive Claude Code notices are still unverified. See [Model routing](docs/MODEL-ROUTING.md).
- Payload-free, rate-limited operator notices report requests queued behind the adapter socket cap and client sockets that the proxy drops at its connection cap.

### Changed

- OpenCode Zen policies live on the provider template, so aliases and custom provider IDs keep the same free-model, retry, catalog and credential-notice rules. A configured key that Zen ignores produces one notice per provider load.
- The build generates runtime bundles at pack time and in CI, and Git no longer tracks `dist/`. A source checkout needs a build before you link or run the CLI, and an install from the published tarball builds automatically.
- CI installs Bun so the native linking test can build a real binary, and the package manager test uses the real cache.

### Fixed

- A client that disconnects now closes its upstream forward, and an upstream reset in the middle of a stream closes the client response as incomplete instead of ending it as a complete answer. Abandoned forwards had collected in one long-running proxy until it ran out of file descriptors.
- The proxy limits local inference to 64 active adapter sockets, above the 31 inbound clients observed. Extra requests wait for a slot. At most 8 free sockets stay for 30 seconds, and active streams never expire.
- The proxy accepts at most 256 clients, probes idle peers with TCP keepalive after 30 seconds, and gives a CONNECT tunnel 10 seconds to establish. Healthy quiet streams survive once the tunnel is up.
- The OpenCode Zen configured-key notice appears regardless of module import order, so the notice no longer disappears when modules load in another order.
- Transient OAuth authentication outages no longer permanently block an account. Leverframe retries only the current client request with bounded backoff and jitter, preserving its neutral instructions and cache key. Genuine credential rejection still stops immediately.
- Custom provider IDs retain their template policies. OpenCode Zen aliases use public-only credentials for inference and report ignored configured keys at registry load. They keep the single-attempt limit without request-time registry lookups for capability resolution.

### Notes

- Install 0.5.3 or later and restart running proxies and Claude Code sessions to get the connection and transport fixes.
- OpenCode Zen is experimental. OpenCode restricts free access from another client, and a request can fail with HTTP 429.
- Model routing stays off until you enable it.

## [0.5.2] - 2026-11-04

### Changed

- The README includes the Orange Slate logo and release badges, with a shorter setup guide and links to detailed documentation.
- Focused module extractions resolve file-size warnings without changing translation or model metadata behavior.

### Added

- The Claude Code model picker shows each model's context size, usage multiplier, and peak-hour cost multiplier in its description.

### Fixed

#### Models and accounts

- OpenCode Go usage multipliers load again after the supplier pricing document moved and split its rates into peak and off-peak rows.
- The usage multiplier label appears only for models from a provider that publishes one, and stays off free models.
- The Claude Code picker adds the model name to an alias that no longer matches its model. For example, an older `deepseek-v4-flash` alias that now reaches V4.1 shows `Deepseek-v4-flash (DeepSeek V4.1 Flash)`.
- Auto suppresses confirmed account credit and quota rejections while trying another eligible account. Confirmed empty accounts remain blocked without blind recovery calls, and a dedicated Leverframe message reports when every eligible account is empty.
- Google and Antigravity quota failures retain the status and retry metadata needed for automatic account failover. Streaming failures record capacity against the selected provider.
- Automated tests use private temporary parents on Linux and compare account-label text independently of terminal color settings.

#### Proxy and transports

- Translated routes now answer Claude Code's thread-continuation requests with a local 400, so Claude Code resends the full history. Teammates on `sol` and `luna` no longer fail after their first turn with "Upstream returned no content".
- Codex Responses terminal events that the AI SDK drops now fail the request with the upstream error code and message, in place of "Upstream returned no content".
- The HTTP proxy decodes gzip, br, deflate, and zstd upstream error bodies before logging and classifying them. The client still receives the original bytes and headers.
- `claudeplus` stops its proxy when the launcher dies, including after SIGKILL on macOS and Linux.

## [0.5.1] - 2026-11-02

### Added

- Add and manage multiple named accounts for every supported API provider, OAuth provider, and custom endpoint. Accounts have editable names and unique 3 to 4 character tags, with automatic tag assignment available.
- Select account-specific models or an explicit Auto pool. Leverframe displays orange account tags, and Claude Code retains account labels with orange badges where its picker supports them.
- Google Antigravity subscription sign-in, account model discovery, streaming, and durable tool-signature continuation. This integration remains experimental, with interactive tool continuation checks pending.

### Fixed

- Antigravity context and output limits now reach model browsing and execution from authenticated metadata. Provider-discovered limits remain dynamic, and missing values stay unconfirmed.
- Adding another account preserves existing credentials and catalogs. Named account requests stay bound to the selected account without silent failover.
- Account catalogs retain independent model availability and limits. Auto excludes undiscovered accounts and accounts that do not offer the requested model once catalog evidence exists.
- Concurrent model refreshes cannot replace a newer catalog with an older result. Removing a secondary anonymous configuration preserves the primary catalog, and removing the primary promotes only the replacement account catalog.

## [0.5.0] - 2026-11-02

### Added

- Quota-aware account pools with session affinity, capacity observations, and explicit balancing and failover settings.
- Optional context summaries, encrypted evidence reuse, and local inference catalog candidates.

### Fixed

- Native Claude model integration, account routing, provider caching, and ChatGPT request-scoped cache affinity survive current Claude Code layouts.
- Native Anthropic requests preserve API versions and report measured usage without inventing unknown fields.

- Subagents on translated provider routes receive neutral runtime instructions, including agents using the CLI and Agent SDK identity variants. Delegated task constraints and native Anthropic subscription identity remain intact.

## [0.4.11] - 2026-10-29

### Fixed

- OpenCode Go requests carry a session identifier and identify Leverframe across Chat Completions, Responses, and Messages transports. Legacy client session metadata now survives translation.
- OpenAI API-key adapters retain custom endpoints and headers, so Go Responses models reach the configured provider.
- OpenCode Go models use their advertised reasoning effort levels, including low effort for DeepSeek V4.1 Flash.

### Changed

- All translated providers receive neutral assistant instructions in place of the client identity. The prompt covers coding and practical help with evidence-based verification. Native Anthropic subscription requests retain their required identity. The prompt sources and preservation boundaries appear in `docs/NEUTRAL-PROMPT.md`.

## [0.4.10] - 2026-10-27

### Fixed

- An in-band error frame on the ChatGPT Responses WebSocket no longer turns into a 502 "Upstream returned no content". The AI SDK dropped the nested `{type:'error', error:{...}}` shape, so the stream ended empty and Claude Code retried the same turn for minutes. Leverframe now fails the request with the upstream status and message. A transient server error still retries before output.
- An error frame on a continued request (sent with `previous_response_id`) before any output now retries once on a fresh socket with the full context, as `previous_response_not_found` already did.
- `leverframe patch` reads a tweakcc-fixed version that carries a prerelease suffix, such as `2.9.14-local.311.1`.
- The model picker patch inserts its render branch before the picker return statement, so it applies to the current Claude Code picker.

### Changed

- The Agent tool model list holds only favorites and aliases, with short names. Other catalog models stay in the `/model` picker. This saves about 3k context tokens per session.
- `claudeplus` routes Claude straight through its per-session Leverframe proxy, without a Headroom proxy in between.

## [0.4.9] - 2026-10-16

### Fixed

- `leverframe patch` works on a Linux binary that tweakcc already repacked. The old and the new `.bun` payloads contain the 8 bytes of the payload address, so the BUN_COMPILED search found 3 matches. The search now accepts only an 8-byte-aligned slot outside the current payload.

## [0.4.8] - 2026-10-16

### Fixed

- `leverframe patch` supports Claude Code 2.1.301. The Agent call signature in 2.1.301 has a new `timing` parameter, so the routing notice and the agent row display did not find their anchor.
- The session-restore allowlist patch accepts the family check in 2.1.301, which adds a guarded term before the last comparison.

## [0.4.7] - 2026-10-14

### Fixed

- `leverframe patch --diagnose` no longer writes to the keyring. The keyring helper has a separate `peek` operation that reads a credential without a journal repair, a chunk cleanup, or a legacy migration. Diagnose in 0.4.6 still ran these steps through the normal read.
- Diagnose reads the fallback credential file without its write lock, so it creates no directory and no lock file. A fallback that it cannot read no longer hides a valid keyring credential.
- When a writer replaces the fallback file during a diagnose read, diagnose reads it again up to three times. If the file keeps changing, diagnose reports the provider as unstable, instead of the older keyring credential.

## [0.4.6] - 2026-10-14

### Fixed

- Claude Code 2.1.292 patches again. The Agent call takes an `enclosingToolUseId` parameter, and the session effort reader takes a defaulted `withHold` options parameter. Both routing anchors accept the old and the new shapes.
- `leverframe patch --diagnose` reports `patched` right after a patch. It no longer reports `config_stale` after every `leverframe claude` launch. Diagnose and `leverframe patch` build the desired config from the provider catalog, the same model set the launch patches. Both read stored credentials without an OAuth refresh, a keyring repair, or a legacy migration, so diagnose stays read-only and network-free. Diagnose lists each provider whose expired OAuth credential the next launch refreshes.
- A launch with a selected model keeps the full catalog in the patch. Launch modes and `leverframe patch` no longer re-patch each other.
- The test suite passes inside a shell launched by Leverframe. The candidate transport tests clear inherited `LEVERFRAME_*` variables.

### Changed

- `leverframe patch` patches every provider catalog model, like `leverframe claude`. Favorites stay first.
- Routing anchor comments give the reason for each optional pattern group.
- The routing binding lookup returns a tagged local or foreign result.

## [0.4.5] - 2026-10-05

### Fixed

- Claude Code 2.1.288 patches again. The Agent tool now awaits its launch in a separate statement before it stores the subagent id. The routing notice anchor accepts both shapes.
- Claude Code 2.1.285 Agent launches no longer fail with `__lfcRoutingEffort is not defined`. Bun does not link import specifiers that Leverframe adds to a compiled chunk. The routing notice now reads the native effort reader with `import.meta.require`. Transform version 21 refreshes existing patches.

## [0.4.4] - 2026-09-30

### Fixed

- OpenAI OAuth declares Codex protocol 0.159.2. Older model minimum versions no longer downgrade it and block GPT-6.1 Sol.
- Removed the HTTP fallback introduced during diagnosis. Both transports reject GPT-6.1 Sol when the request declares the older protocol.

## [0.4.3] - 2026-09-30

### Fixed

- Claude Code 2.1.285 supports the model picker state getter and imports the native Agent effort reader when needed. Transform version 20 refreshes existing patches.
- GitHub Copilot catalog and inference requests use the documented CLI integration header to discover current account models.
- Copilot accepts catalog effort arrays and keeps their reported levels for inference.
- OpenAI OAuth retries through HTTP when WebSockets explicitly reject the requested model before output.

## [0.4.2] - 2026-09-23

### Changed

- GitHub Copilot uses direct HTTP with the existing GitHub device login. It requires no GitHub SDK or CLI runtime.
- Copilot model discovery uses authenticated account metadata for supported protocols, capabilities, and token limits. Missing values remain unconfirmed.
- Copilot requests retain caller-owned tools and output limits across Chat Completions, Responses, and Anthropic Messages routes.
- Successful model refresh migrates old Copilot SDK routing metadata without replacing saved credentials or aliases.
- The repository no longer includes VBW planning files or workflow instructions.

### Fixed

- The packaged `claudeplus` command resolves its executables from PATH or explicit overrides. Concurrent launches serialize proxy startup, then run with separate ports and session files.
- Claude Code 2.1.280 patches the model picker and Agent routing when minified names repeat or Agent helpers move between modules. Patch transform version 19 refreshes existing installations.
- Agent notices retain configured model names and show the model ID when Claude Code no longer exposes its display helper to the Agent module.
- Empty or failed provider completions report an upstream error instead of successful empty content. Streaming requests can use the existing bounded retry policy before output. Partial output and tool calls prevent replay.
- Completion context checks include cached input and use the confirmed route limit in proxy mode. Diagnostics distinguish total and uncached input, normalized finish reasons, and raw provider reasons.
- Streams require a terminal completion event. Signed reasoning blocks remain available for subsequent turns even when the provider omits summary text.

## [0.4.1] - 2026-09-11

### Fixed

- Claude Code 2.1.266 launches in proxy mode with confirmed context limits and working default/maximum selection. Patch transform version 17 refreshes existing installations.
- Agent launch notices display the agent type, resolved model, and effective child effort. Effort reflects inherited settings and environment overrides. Native subscription models retain their display names.
- Bare Claude model IDs keep Anthropic subscription routing when a third-party provider offers the same model. Scoped Leverframe IDs and configured aliases still select the provider.
- Third-party requests retain callable tools when Headroom, a separate proxy, injects Anthropic server-side tool search. Client-side ToolSearch continues to load tools on demand.
- Patch diagnostics report incompatible required anchors on unpatched installations.
- z.ai Coding Plan discovery uses fresh supplier context metadata when its model list omits limits, keeping confirmed models available in proxy mode.

### Added

- A packaged claudeplus launcher prepares Claude and the proxy from one fresh model catalog, preserves subscription authentication and user settings, and passes confirmed context limits to Headroom. Headroom uses one worker, cache mode, aligned stream timeouts, and its MCP retrieval server.
- Authenticated `GET /v1/leverframe/context-metadata` exposes confirmed limits from active proxy routes for wrapper integrations.

## [0.4.0] - 2026-09-07

### Added

- Claude Code shows one external model row, then offers a choice between the default and maximum context limits from fresh provider metadata. Picker labels, native context calculations, and proxy enforcement use the same selected limit.

- Supported Claude Code Agent launches show a colored routing confirmation with the resolved model and effective reasoning level through Claude Code's notification UI. The notice leaves process output untouched.
- Context infrastructure for budgeting, compaction planning, summaries, trusted metadata, encrypted memory, local inference profiling, retention, vector memory, and worker supervision.
- Read-only patch diagnostics with installation identity, version support, manifest, drift, transaction, lock, and legacy recovery details.
- Quality, testing, and technical-debt documents for the context and compaction work.

### Changed

- Binary patch transform version 13 supports model and context selection in Claude Code 2.1.263. Launch reconciliation refreshes stale patch configuration after provider discovery. Launches without a context selection endpoint omit the secondary context choices.
- External selection requires fresh discovery. Missing model capabilities and limits remain unknown, while Anthropic models retain native passthrough.
- The context-ceiling CLI flags return migration guidance. Stored ceiling preferences remain available for diagnostics, and users choose context modes through Claude Code's model picker.
- Claude Code binary patching now requires version 2.1.223 or newer. Older installations receive an upgrade instruction while proxy mode remains available.
- ChatGPT/Codex OAuth context windows now use positive finite provider metadata. Missing or invalid values remain unconfirmed.
- Context budgeting uses named token costs instead of positional array indexes.

### Fixed

#### Model routing

- Astra requests use reported reasoning, transport, and minimum client requirements. External model discovery no longer infers capabilities from model names.
- Invalid external context choices return an error instead of reaching Anthropic passthrough.
- GitHub Copilot failures report the upstream reason. Copilot emits `assistant.turn_end` before `session.error`, which previously closed the turn before Leverframe read the cause. An exhausted quota now reports as HTTP 402 with its own message.
- Provider metadata retains reported context windows, and bundled template constants no longer overwrite live values.
- Model alias and context lookup tables use null-prototype objects to prevent prototype-key collisions.

#### Native patching

- Native patching separates wrapper and payload paths and passes the verified installation version into extraction fallback. Diagnostics distinguish cached configuration drift from binary incompatibility.
- Patch verification grants the owner execute permission on stored baselines before running `<binary> --version`. The previous read-only mode caused "embedded version unavailable" errors and prevented repeated patching.
- A missing `node-lief` no longer surfaces as an unreadable Claude Code binary. Inspection failures report their real cause instead of a fabricated ambiguous injection marker.
- Claude Code 2.1.226 Agent model validation now supports the current function-style schema while retaining the legacy enum schema.
- Patch publication records the staged binary identity before the atomic rename, closing a crash-recovery gap.
- Repeated patching recognizes complete injected sites even when post-publication signing changes the exact binary hash.

### Safety

- Leverframe rejects unsupported versions before binary inspection or patch-state mutation. Restore remains available for valid existing state.
- Patch transforms remain fail-closed when a required anchor is missing or ambiguous.
- The new compaction infrastructure remains outside the production request path until its integration evidence is complete.

## [0.3.9] - 2026-08-16

### Fixed

- Configuration normalizes model aliases to lowercase, matching Claude Code's patched identities and restoring short-alias routing for Kimi, GitHub Copilot, OpenCode Go, and other non-OpenAI providers.
- Existing mixed-case aliases work immediately on read. The next preference write persists their normalized form without changing provider or upstream model identifiers.
- `models --alias` and `models --unalias` use the same canonical alias identity.

### Safety

- Aliases that collide after lowercase normalization fail with both conflicting targets instead of silently selecting a route.
- Malformed external alias entries fail with an actionable configuration error, while unknown model ids continue to fail closed to Anthropic passthrough.

## [0.3.8] - 2026-08-14

### Added

- Live Claude Code provider smoke test (`tests/live-provider-claude-smoke.test.ts`) that routes each configured provider through `leverframe claude --proxy` with `--bare --tools ""`. Quota and rate-limit responses count as pass.
- Copilot message tests for latest-turn-only image attachment on stateful sessions.
- Credential durability test for self-healing a stale active journal when the published credential is missing.

### Changed

- Catalog startup loads provider credentials sequentially, reducing Linux D-Bus keyring timeouts for configurations with many providers.
- Copilot stateful sessions attach images from the latest user turn only, not the full conversation history.
- Build copies `keyring-child.mjs` with Node `copyFileSync` instead of `cp` for cross-platform compatibility.

### Fixed

- `--bare` Claude Code proxy runs authenticate correctly (Anthropic origin pinning, placeholder key handling, passthrough OAuth on macOS via `security` CLI).
- Anthropic usage-limit responses map to client-facing 400 instead of 503 where appropriate.
- V2 patch false positive when smoke tests use a temporary `LEVERFRAME_HOME`.
- Keyring journal self-heals when the active descriptor is stale. Clears orphaned retired chunks, verifies journal removal, and drops only retired chunk material when the published slot is empty.
- Credential reads auto-repair transient keyring integrity errors before falling back or failing. Staged fallback still wins over a readable but older keyring value.
- After a successful auto-repair that leaves the leverframe slot empty, legacy `clodex`/`relay-ai` secrets are not revived. Post-repair re-read failures still allow legacy migration.
- Copilot rejects remote non-image file parts in serialized history (requires `image/*` media type).
- CI secret scan allowlists the documented HTTP proxy placeholder key. Provenance test timeout adjusted for Ubuntu CI.
