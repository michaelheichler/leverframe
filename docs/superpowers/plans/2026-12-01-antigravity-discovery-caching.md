# Antigravity implementation plan

The owner authorized implementation without another design review.

1. Derive the Antigravity Hub user agent from installed app metadata or an explicit version override. Use it for discovery, onboarding, polling and inference. Do not pin release versions or guess models. Verify header consistency and invalid metadata handling.
2. Preserve reported thinking, image, video, MIME and quota metadata through catalog materialization. Remove name-based reasoning claims and unconditional tool capabilities. Verify unknown metadata stays unknown.
3. Preserve Antigravity conversation prefixes through context policy. Keep local immutable preparation caching account-scoped and content-scoped, bounded, and separate from inference replay. Verify invalidation and isolation. Retain signature and cache-usage behavior.
4. Refresh the connected account catalog. Save verified high-effort Neon and Carbon variants under the requested aliases, preserving other favorites and settings. Verify patch resolution and apply the existing patch workflow.
5. Run isolated deterministic regressions, typecheck, lint, build and package validation. Inspect changes and update the caching documentation with evidence and limits. Do not run headless Claude.

## Review focus

- Missing client metadata must not silently advertise a fabricated version.
- Successive requests must retain session and prompt content.
- A cache entry from one account must never serve another account.
- Absent cache counters must stay distinct from zero.
- Aliases must reference models from the fresh authenticated response.

## Effort-selection correction

The owner requires each Claude Code effort selection to change the Antigravity upstream variant while retaining the alias. Discovery will retain an effort-to-model map for every available provider group. Every member will advertise all available group efforts and retain its original effort as the default. No model or effort table supplies these values.

Request translation will carry the selected effort through the Antigravity adapter without encoding it as public Gemini thinking configuration. The authenticated request will resolve the target against its account-owned cached group, rejecting unavailable or mismatched variants. The login patch will expose the complete discovered effort list. Tests must inspect the actual subscription envelope for successive selections on one model handle and for both streaming modes. Update the installed package, refresh only Antigravity, and reapply the patch after verification.
