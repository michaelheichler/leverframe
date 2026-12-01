# Antigravity discovery and caching

Status: Implementation authorized on December 1, 2026.

## Goal and evidence

Discover Neon and Carbon through subscription OAuth without model tables. Preserve upstream caching and reuse local summaries and deterministic preparation where inputs match.

The live authenticated catalog on December 1, 2026 returned 17 entries, including nine Gemini entries, and neither requested model. Leverframe currently queries daily-cloudcode-pa.googleapis.com. This does not establish availability through the current Google client.

The parser reads context and output limits, image support and quota. It infers reasoning effort from ID suffixes and advertises tools unconditionally. It omits supportsThinking, supportsVideo and supportedMimeTypes from the live response.

The transport forwards session identity, restores tool signatures and preserves usage counters. Leverframe already stores summary references locally. None of these facts prove subscription cache hits.

## Approaches

1. Refresh the existing endpoint and add aliases. The live catalog lacks both requested models.
2. Follow current Google client discovery and protocol metadata. Recommended because it can establish the current subscription contract without guessed model IDs.
3. Guess IDs or replay inference responses. Reject because guesses violate the discovery requirement and response replay can return stale answers and tool calls.

## Proposed work

Use Google service metadata directly, with no Google app or CLI dependency. Resolve the current client release from the public update manifest and cache it locally. Update discovery and transport according to verified protocol evidence. Preserve provider-reported capabilities through registry materialization and the login patch. Leave absent metadata unknown.

Keep account, model, session, system instructions, tool schemas and thought signatures stable when their inputs remain unchanged. Preserve cache counters and distinguish missing data from zero. Do not invent TTLs or public API cache controls for the subscription endpoint.

Reuse local summaries and deterministic preparation with content, settings and account isolation. Invalidate entries when source inputs change. Do not replay inference or tool execution.

After fresh discovery exposes both models, save their favorites and aliases through existing configuration APIs and verify patch resolution. Ask about variant selection only if the catalog offers multiple variants without a base model.

## Checks and limits

Use isolated HOME and LEVERFRAME_HOME for tests. Verify metadata propagation, stable serialization, isolation, invalidation, streaming usage and alias resolution. Run relevant tests, build, typecheck and lint. Run graph impact analysis before changing symbols. Never run headless Claude.

Fixture tests prove serialization and accounting behavior. Observed upstream usage must establish actual cache hits. Google documents implicit caching only for Gemini 4 in the public API, which does not establish subscription behavior.

## Sources

- https://antigravity.google/docs/models
- https://aistudio.google.com/docs/caching
