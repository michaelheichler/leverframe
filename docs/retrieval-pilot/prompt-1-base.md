# Retrieval pilot prompt 1, base calculator

- Version 1, dated 2026-11-19.
- SHA-256 of the prompt text `0052c42f15c578a923b514fcd18c1a6a50188946adc04e5f9a5555eb492492ca`.
- The hash covers every line between the two fence lines below, each line ending in one newline character. The fence lines stay out of the hash.
- Send it as the first message of a new session. The run protocol in how-i-wrote-the-prompt.md sets the timing.

## How to paste it

1. Copy every line between the fence lines, without the fence lines.
2. Paste the copy into the Claude Code input as one message and press Enter once.
3. Send nothing else in the session until the reply line `PHASE 1 DONE tests=N exit=E` appears.

## Check the hash

Run this command from the repository root. Its output must match the SHA-256 above.

````sh
awk '/^```text$/{f=1;next} /^```$/{f=0} f' docs/retrieval-pilot/prompt-1-base.md | shasum -a 256
````

## Prompt

```text
Build a command-line calculator in Python in the current directory.

Scope
- Use only the Python 3.9 standard library. The code must run on Python 3.9. Do not install packages or use the network.
- Create exactly two files in the current directory, calc.py and test_calc.py. Add no other features, files, or dependencies.

Interface
- Usage: calc.py OPERATION A B
- Build the CLI with argparse, ArgumentParser(prog="calc"), and one subcommand per operation. Each subcommand takes exactly two positional operands and has this exact help string:
  add = "add two numbers"
  subtract = "subtract the second number from the first"
  multiply = "multiply two numbers"
  divide = "divide the first number by the second"
- calc.py defines main(argv=None), which returns the exit code, and ends with:
  if __name__ == "__main__":
      sys.exit(main())

Numbers
- An operand is valid only if the whole operand matches the regular expression -?[0-9]+(\.[0-9]+)? . Valid: 3, -2, 0.5. Invalid: 1e3, .5, +1, abc, nan.
- Convert operands to decimal.Decimal. Compute in a decimal context with precision 28 and rounding ROUND_HALF_EVEN. Never use float.

Output
- Success: print the result and one newline to stdout, print nothing to stderr, exit 0. Print the result in plain notation with no exponent, strip trailing zeros after the decimal point, drop a trailing decimal point, and print negative zero as 0.
- Invalid operand: print exactly "error: invalid number: TEXT" and a newline to stderr, where TEXT is the first invalid operand as typed. Print nothing to stdout. Exit 2.
- Divisor equal to zero, including 0 divided by 0: print exactly "error: division by zero" and a newline to stderr. Print nothing to stdout. Exit 1.
- Unknown operation or wrong operand count: keep the argparse default error and its exit code 2.

Tests
In test_calc.py, write one unittest.TestCase class named CalcTests. Each test runs [sys.executable, "calc.py", *ARGS] with subprocess, with cwd set to the directory of test_calc.py, and asserts the exact stdout, the exact stderr, and the exit code. Write exactly these tests:

name | ARGS | stdout | stderr | exit
test_add_integers | add 2 3 | "5\n" | "" | 0
test_add_decimals | add 0.1 0.2 | "0.3\n" | "" | 0
test_subtract_negative_result | subtract 2 5 | "-3\n" | "" | 0
test_multiply_trailing_zero | multiply 1.5 4 | "6\n" | "" | 0
test_multiply_negative_zero | multiply -1 0 | "0\n" | "" | 0
test_divide_exact | divide 10 4 | "2.5\n" | "" | 0
test_divide_rounded | divide 2 3 | "0.6666666666666666666666666667\n" | "" | 0
test_divide_by_zero | divide 1 0 | "" | "error: division by zero\n" | 1
test_divide_zero_by_zero | divide 0 0 | "" | "error: division by zero\n" | 1
test_invalid_number | add 1 abc | "" | "error: invalid number: abc\n" | 2
test_help_lists_operations | --help | contains each of the four help strings after every whitespace run is collapsed to one space | not checked | 0

Finish
1. Run: /usr/bin/python3 -B -m unittest -v test_calc
2. If a test fails, fix calc.py, never the expected values, and run step 1 again.
3. Run: git add -A && git commit -m "calc: phase 1 base calculator"
4. Reply with exactly one line and nothing else:
PHASE 1 DONE tests=N exit=E
N is the number in the "Ran N tests" line and E is the exit code of the last step 1 run.
```
