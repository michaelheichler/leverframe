# Phase 0 replay check, 2026-11-20

## Result

The patched client sent the retrieval block on the first request, resent it with identical bytes on every later request, and restored it with identical bytes after a restart and `--continue`. Phase 0 of [the built-in retrieval plan](../superpowers/plans/2026-11-19-builtin-retrieval.md) passes. The proxy does not need to reinsert anything.

## Setup

The harness lives in `experiments/replay-check/`, which git ignores. It holds a disposable copy of Claude Code 2.1.325 with a sentinel transform, a loopback recorder that answers with scripted replies, and a sandbox profile that allows only loopback traffic. No request reached a provider. The lead drove both runs interactively through tmux on 2026-11-20 between 00:16 and 00:25 local time.

The transform appended the text of `sentinel.txt` as an ordinary text block to the committed human row after `MXt` returned. The patch matched exactly one builder and one `MXt` return in `chunk-e64h8b90.js`.

## Patched run

| Request | Messages | Sentinel A | Sentinel B | Lookups so far |
| --- | ---: | --- | --- | ---: |
| 001, first prompt | 2 | message 0, block 1 | none | 1 |
| 002, tool turn | 4 | message 0, block 1 | none | 1 |
| 003, second prompt | 6 | message 0, block 1 | message 5, block 1 | 2 |
| 004, third prompt | 8 | message 0, block 1 | message 5, block 1 | 3 |
| 005, after resume | 10 | message 0, block 1 | message 5, block 1 | 4 |

- With the `cache_control` marker removed, each sentinel block had exactly one serialized form across all five requests.
- From one request to the next, system text, tools and the whole earlier message history stayed byte-identical, except for one message after the resume.
- The tool turn caused no lookup. Each human prompt caused exactly one.

## Control run with the unpatched client

The lead ran the same sequence with the installed, unpatched Claude Code 2.1.325 and its own temporary home.

| Step | Identical earlier history | First difference |
| --- | --- | --- |
| request 1 to 2 | 0 of 2 messages | the first human message changed from `[{type:"text",...}]` to a plain string |
| request 2 to 3 | 4 of 4 | none |
| request 3 to 4, across resume | 5 of 6 | the last human message changed from block form to a plain string |

Claude Code sends the newest human message in block form while it carries the moving `cache_control` marker, and in plain string form later. The patched run showed the same switch only on a message without a sentinel. The switch belongs to Claude Code and appears without retrieval. A row that carries a retrieval block keeps block form, because it holds two blocks.

## Deviations

- In the patched run the exit keystroke did not close the client, so `./start.sh --continue` reached the session as a third prompt (request 004, no sentinel). The lead then ended the client with SIGTERM and resumed. The harness compare script reports FAIL for that reason and because it compares the moving `cache_control` marker. The lead compared the requests again without the marker, as the table shows.
- One patched run and one control run cover only the Anthropic request shape of Claude Code. Phase 4 of the plan still checks the translated routes.
