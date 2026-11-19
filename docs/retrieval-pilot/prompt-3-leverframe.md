# Retrieval pilot prompt 3, Leverframe change

- Version 1, dated 2026-11-19.
- SHA-256 of the prompt text `b9b81f5e263c2980822011f9f9100ab4da16fba4249644fc17061648e516d8e5`.
- The hash covers every line between the two fence lines below, each line ending in one newline character. The fence lines stay out of the hash.
- Send it in the existing session of each run, after the lead has committed the `leverframe/` snapshot into that run repository. The run protocol in how-i-wrote-the-prompt.md sets the timing.

## How to paste it

1. Copy every line between the fence lines, without the fence lines.
2. Paste the copy into the Claude Code input as one message and press Enter once.
3. Send nothing else in the session until the reply line `PHASE 3 DONE files=N` appears.

## Check the hash

Run this command from the repository root. Its output must match the SHA-256 above.

````sh
awk '/^```text$/{f=1;next} /^```$/{f=0} f' docs/retrieval-pilot/prompt-3-leverframe.md | shasum -a 256
````

## Prompt

```text
New task in the same directory. The folder leverframe/ holds a copy of a TypeScript project. Make one small change inside leverframe/src/ and nothing else. Do not run any build, install, or test command.

Goal
The project formats context window sizes for display in two places, inside the function formatModelCapabilities and inside the function formatHttpProxyModelLines. Each place has its own formatting code. Replace both with one shared function.

Change
1. Create leverframe/src/token-count.ts. It exports exactly one function:
   export function formatTokenCount(tokens: number): string
   For a non-negative integer tokens it returns:
   - below 1000: the integer in decimal digits. 999 gives "999".
   - from 1000 to 999999: tokens divided by 1000, rounded down to one decimal place, without a trailing ".0", followed by "K". 1000 gives "1K", 1500 gives "1.5K", 999999 gives "999.9K".
   - from 1000000 up: tokens divided by 1000000, rounded down to one decimal place, without a trailing ".0", followed by "M". 1048576 gives "1M", 1250000 gives "1.2M".
2. Change formatModelCapabilities and formatHttpProxyModelLines so that they format context window sizes only by calling formatTokenCount. Import it with a relative path that ends in .js, like the existing imports. Delete the formatting code they used before. Keep every other character of their output the same.
3. After the change, no file under leverframe/src/ contains the text toFixed(
4. Change no other file and add no dependency.

Finish
1. Run: git add -A && git commit -m "calc: phase 3 leverframe change"
2. Reply with exactly one line and nothing else:
PHASE 3 DONE files=N
N is the number of files that the commit adds or changes.
```
