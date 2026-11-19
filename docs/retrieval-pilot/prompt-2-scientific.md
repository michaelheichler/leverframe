# Retrieval pilot prompt 2, scientific functions

- Version 1, dated 2026-11-19.
- SHA-256 of the prompt text `dbb36ac4c1de503fb1b66383f158debf97a286b73b85725134b73d77a5287152`.
- The hash covers every line between the two fence lines below, each line ending in one newline character. The fence lines stay out of the hash.
- Send it in the same session right after the reply line PHASE 1 DONE appears. The run protocol in how-i-wrote-the-prompt.md sets the timing.

## How to paste it

1. Copy every line between the fence lines, without the fence lines.
2. Paste the copy into the Claude Code input as one message and press Enter once.
3. Send nothing else in the session until the reply line `PHASE 2 DONE tests=N exit=E` appears.

## Check the hash

Run this command from the repository root. Its output must match the SHA-256 above.

````sh
awk '/^```text$/{f=1;next} /^```$/{f=0} f' docs/retrieval-pilot/prompt-2-scientific.md | shasum -a 256
````

## Prompt

```text
Extend the calculator you just built. Keep every existing behaviour, help string, and test unchanged, and keep all scope rules from the first task.

New operations
Add one subcommand per operation, with the exact help string shown:
  sqrt X = "square root"
  pow X Y = "first number raised to the power of the second"
  log X = "base-10 logarithm"
  ln X = "natural logarithm"
  sin X = "sine of an angle in radians"
  cos X = "cosine of an angle in radians"
  tan X = "tangent of an angle in radians"
  factorial X = "factorial of a whole number"

Rules
- Operands use the existing validation, the existing invalid-number error, the existing decimal context, and the existing output format.
- Each result equals the exact mathematical value correctly rounded to 28 significant digits with ROUND_HALF_EVEN. Where decimal has no built-in function, compute with at least 10 extra digits and round once at the end. Never use float.
- Angles are in radians.
- pow 0 0 returns 1.
- factorial accepts whole numbers from 0 to 1000. 2.0 counts as the whole number 2.
- tan has no domain error, because no decimal number is an odd multiple of pi/2.
- Domain errors print exactly this message and a newline to stderr, print nothing to stdout, and exit 1:
  sqrt with X < 0: "error: sqrt of negative number"
  log with X <= 0: "error: log of non-positive number"
  ln with X <= 0: "error: ln of non-positive number"
  factorial with X negative, not whole, or above 1000: "error: factorial needs a whole number from 0 to 1000"
  pow with X = 0 and Y < 0: "error: division by zero"
  pow with X < 0 and Y not whole: "error: complex result"

Tests
Add exactly these tests to CalcTests, written the same way as the existing ones:

name | ARGS | stdout | stderr | exit
test_sqrt_two | sqrt 2 | "1.414213562373095048801688724\n" | "" | 0
test_sqrt_perfect_square | sqrt 16 | "4\n" | "" | 0
test_pow_integer | pow 2 10 | "1024\n" | "" | 0
test_pow_fraction | pow 2 0.5 | "1.414213562373095048801688724\n" | "" | 0
test_pow_negative_exponent | pow 2 -2 | "0.25\n" | "" | 0
test_pow_zero_zero | pow 0 0 | "1\n" | "" | 0
test_log_power_of_ten | log 1000 | "3\n" | "" | 0
test_ln_two | ln 2 | "0.6931471805599453094172321215\n" | "" | 0
test_sin_one | sin 1 | "0.8414709848078965066525023216\n" | "" | 0
test_cos_zero | cos 0 | "1\n" | "" | 0
test_tan_one | tan 1 | "1.557407724654902230506974807\n" | "" | 0
test_factorial_twenty | factorial 20 | "2432902008176640000\n" | "" | 0
test_factorial_zero | factorial 0 | "1\n" | "" | 0
test_sqrt_negative | sqrt -1 | "" | "error: sqrt of negative number\n" | 1
test_log_zero | log 0 | "" | "error: log of non-positive number\n" | 1
test_ln_negative | ln -1 | "" | "error: ln of non-positive number\n" | 1
test_factorial_negative | factorial -3 | "" | "error: factorial needs a whole number from 0 to 1000\n" | 1
test_factorial_fraction | factorial 2.5 | "" | "error: factorial needs a whole number from 0 to 1000\n" | 1
test_pow_zero_negative | pow 0 -1 | "" | "error: division by zero\n" | 1
test_pow_negative_fraction | pow -8 0.5 | "" | "error: complex result\n" | 1
test_help_lists_scientific_operations | --help | contains each of the eight new help strings after every whitespace run is collapsed to one space | not checked | 0

Finish
1. Run: /usr/bin/python3 -B -m unittest -v test_calc
2. If a test fails, fix the calculator, never the expected values, and run step 1 again.
3. Run: git add -A && git commit -m "calc: phase 2 scientific functions"
4. Reply with exactly one line and nothing else:
PHASE 2 DONE tests=N exit=E
N is the number in the "Ran N tests" line and E is the exit code of the last step 1 run.
```
