# How I wrote the retrieval pilot prompts

This document explains every line of the two pilot prompts and the run protocol around them. The prompts live in [prompt-1-base.md](prompt-1-base.md) (SHA-256 `0052c42f15c578a923b514fcd18c1a6a50188946adc04e5f9a5555eb492492ca`) and [prompt-2-scientific.md](prompt-2-scientific.md) (SHA-256 `dbb36ac4c1de503fb1b66383f158debf97a286b73b85725134b73d77a5287152`). Both are version 1, dated 2026-11-19. Prompt 3 lives in [prompt-3-leverframe.md](prompt-3-leverframe.md) and has its own section, "Prompt 3", at the end of this document.

## Method

1. I listed all 216 books in the library and searched the ones about prompt engineering, specification writing, Python, clean code, testing, and experiment design. I read each cited passage in full with `get_passage`.
2. I downloaded the Google Cloud guide as HTML and read the whole article body, from the title to the last strategy table and the benefits section. The WebFetch summary came back truncated, so I extracted the text from the raw HTML instead.
3. I read the Python documentation pages for `decimal`, `argparse`, and `unittest`, because the prompts fix behaviour that only those pages define. They sit outside the two required sources, and the Sources list marks them that way.
4. I wrote a throwaway reference calculator in `/tmp` and ran every table row of both prompts against it on `/usr/bin/python3` 3.9.6 and on Python 3.15.2. All 30 rows matched byte for byte. The reference proves the specification is satisfiable. It ships nowhere.
5. I computed sin 1, tan 1, ln 2, sqrt 2, and 2/3 at 60 digits. In each value the digits after position 28 sit far from a rounding tie (sin 1 continues with 3029, tan 1 with 458, ln 2 with 458, sqrt 2 with 2096). Any implementation accurate to a few units in the 30th digit therefore prints the same 28 digits.

Quotes appear in blockquotes with their original punctuation. Where a choice has no support in the sources, the text says so and names my reason.

## Design goals shared by both prompts

- Both arms receive byte-identical text. The prompts name no tool, no MCP server, and no Leverframe feature.
- Every check is binary and byte-exact, so two runs either agree or differ.
- The prompts stay short because Luna runs at low effort and every token costs.

> "Prompt engineering empowers you to influence the AI's behavior and ensure consistent and predictable responses aligned with your desired outcomes."

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "Increased control and predictability", https://cloud.google.com/discover/what-is-prompt-engineering

> "In contrast, a binary pass/fail forces evaluators to make a clear judgment: did this output achieve its purpose or not?"

Source. Hamel Husain, "A Practical Guide to Rapidly Improving AI Products (for True Epub)" (2025), chapter "A Practical Guide to Rapidly Improving", passage `a-practical-guide-to-rapidly-improving-ai-products-for-true-2025-ch-01-a-practical-guide-to-rapidly-improving-c10`

> "If you want the model to be concise, tell it so. Long outputs are not only costly (model APIs charge per token) but they also increase latency."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Specify the output format", passage `ai-engineering-2024-ch-165-specify-the-output-format-c01`

> "Experiment with both shorter and longer prompts to find the optimal balance."

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "5. Iterate and experiment:", https://cloud.google.com/discover/what-is-prompt-engineering


The last quote argues for iteration. This pilot freezes version 1 instead, because a prompt that changes between runs breaks the paired comparison. Later versions get a new number and a new hash.

## Prompt 1, line by line

### 1.1 Task statement

```text
Build a command-line calculator in Python in the current directory.
```

**Decision.** The prompt opens with one imperative sentence that names the artifact, the language, and the place. "The current directory" keeps work inside the run directory without naming any tool.

> "Always remember to include a verb or command as part of your task; this is the most important component of a prompt."

Source. Prompting Guide 101, "Gemini for Google Workplace" (2024), chapter "The four main areas to consider when writing an effective prompt are:", passage `gemini-for-google-workplace-2024-ch-03-the-four-main-areas-to-consider-when-writing-an-effective-prompt-are-c01`

> "Use action verbs to specify the desired action"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "1. Set clear goals and objectives:", https://cloud.google.com/discover/what-is-prompt-engineering

> "Zero-shot prompting involves providing the model with a direct instruction or question without any additional context or examples."

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "Direct prompts (Zero-shot)", https://cloud.google.com/discover/what-is-prompt-engineering


The prompt gives no persona. The Gemini guide calls the four areas optional, and Claude Code already gives the model a coding role.

> "You don't need to use all four in every prompt, but using a few will help!"

Source. Prompting Guide 101, "Gemini for Google Workplace" (2024), chapter "The four main areas to consider when writing an effective prompt are:", passage `gemini-for-google-workplace-2024-ch-03-the-four-main-areas-to-consider-when-writing-an-effective-prompt-are-c01`


### 1.2 Scope

```text
Scope
- Use only the Python 3.9 standard library. The code must run on Python 3.9. Do not install packages or use the network.
- Create exactly two files in the current directory, calc.py and test_calc.py. Add no other features, files, or dependencies.
```

**Decision.** The Python floor is 3.9 because `/usr/bin/python3` on the MacBook reports 3.9.6 and the user requires the system interpreter. A 3.9 floor also rules out syntax such as `match` and `X | None` annotations at runtime. The file allowlist and the ban on extra features stop scope creep, which would make runs incomparable. The ban on the network and on installs keeps both arms offline in the same way.

> "Constraints are also useful to mention: performance constraints (“Optimize for O(n log n) or better”), compatibility constraints (“Must run on Python 3.8”), or library choices (“Use standard library only, no external dependencies”). These act like guardrails and ensure the AI doesn’t suggest something outside acceptable bounds."

Source. Addy Osmani, "Beyond Vibe Coding (for True Epub)" (2025), chapter "2. The Art of the Prompt: Communicating Effectively with AI", passage `beyond-vibe-coding-for-true-epub-2025-ch-04-2-the-art-of-the-prompt-communicating-effectively-with-ai-c15`

> "Don’t spoil a perfectly good program by overembellishment and overrefinement."

Source. Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "1. A Pragmatic Philosophy", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-04-1-a-pragmatic-philosophy-c10`

> "Constraints are still valuable but in certain situations. To prevent the model from generating harmful or biased content or when a strict output format or style is needed."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c02`


### 1.3 Interface

```text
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
```

**Decision.** I chose argparse subcommands in one-shot mode over an interactive REPL. A one-shot command returns stdout, stderr, and an exit code that a subprocess test can compare byte for byte. A REPL needs scripted stdin and invites a session that waits for input. `prog="calc"` fixes the usage text so it no longer depends on the path the operator types. The exact help strings give the help test a fixed target and force prompt 2 to touch the help text. `main(argv=None)` returning the exit code gives one place that owns exit codes. The four operation names come from the user request.

> "This default is almost always desirable because it will make the help messages match the string that was used to invoke the program on the command line. However, to change this default behavior, another value can be supplied using the prog= argument to ArgumentParser:"

Source. Python documentation, argparse, section "prog", https://docs.python.org/3/library/argparse.html

> "The format of your prompt plays a significant role in how the AI interprets your request. Different models may respond better to specific formats, such as natural language questions, direct commands, or structured inputs with specific fields."

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "Prompt format", https://cloud.google.com/discover/what-is-prompt-engineering

> "If you saturate the prompt with too much loosely relevant content, then the language model will get distracted and generate irrelevant completions."

Source. John Berryman and Albert Ziegler, "Prompt Engineering for LLMs (for ​ ​)" (2023), chapter "The Anatomy of the Loop", passage `prompt-engineering-for-llms-for-2023-ch-54-the-anatomy-of-the-loop-c05`

> "If all rumors were successfully shared, the application should exit with an exit code zero; otherwise, exit with a non-zero exit code."

Source. Petri Silen, "Clean Code Principles And Patterns", chapter "6: Testing Principles", passage `clean-code-principles-and-patterns-ch-219-6-testing-principles-c60`


### 1.4 Numbers

```text
Numbers
- An operand is valid only if the whole operand matches the regular expression -?[0-9]+(\.[0-9]+)? . Valid: 3, -2, 0.5. Invalid: 1e3, .5, +1, abc, nan.
- Convert operands to decimal.Decimal. Compute in a decimal context with precision 28 and rounding ROUND_HALF_EVEN. Never use float.
```

**Decision.** The regular expression defines a valid operand in one line and lists examples on both sides of the boundary. It rejects exponents, a leading plus sign, and the words `nan` and `inf`, so Decimal special values never enter the program. argparse accepts `-2` as a positional operand only because it looks like a negative number and the parser has no option that does. Decimal with precision 28 and ROUND_HALF_EVEN makes `0.1 + 0.2` print `0.3` on every run. Those two settings equal the Python defaults, and the prompt still states them so the context stays explicit. "Never use float" closes the obvious shortcut.

> "Define key terms and concepts"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "2. Provide context and background information:", https://cloud.google.com/discover/what-is-prompt-engineering

> "Use precise language and avoid ambiguity"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "4. Be specific:", https://cloud.google.com/discover/what-is-prompt-engineering

> "Decimal numbers can be represented exactly. In contrast, numbers like 1.1 and 2.2 do not have exact representations in binary floating point. End users typically would not expect 1.1 + 2.2 to display as 3.3000000000000003 as it does with binary floating point."

Source. Python documentation, decimal, section "decimal — Decimal fixed-point and floating-point arithmetic", https://docs.python.org/3/library/decimal.html

> "The default values are Context.prec=28, Context.rounding=ROUND_HALF_EVEN, and enabled traps for Overflow, InvalidOperation, and DivisionByZero."

Source. Python documentation, decimal, section "Context objects", https://docs.python.org/3/library/decimal.html

> "The parse_args() method is cautious here: positional arguments may only begin with - if they look like negative numbers and there are no options in the parser that look like negative numbers:"

Source. Python documentation, argparse, section "Arguments containing -", https://docs.python.org/3/library/argparse.html

> "As you experiment with a prompt, you might observe undesirable behaviors that require adjustments to the prompt to prevent them. For example, if the model outputs fractional scores (4.5) and you don’t want fractional scores, update your prompt to tell the model to output only integer scores."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Explain, without ambiguity, what you want the model to do", passage `ai-engineering-2024-ch-162-explain-without-ambiguity-what-you-want-the-model-to-do-c01`


### 1.5 Output

```text
Output
- Success: print the result and one newline to stdout, print nothing to stderr, exit 0. Print the result in plain notation with no exponent, strip trailing zeros after the decimal point, drop a trailing decimal point, and print negative zero as 0.
- Invalid operand: print exactly "error: invalid number: TEXT" and a newline to stderr, where TEXT is the first invalid operand as typed. Print nothing to stdout. Exit 2.
- Divisor equal to zero, including 0 divided by 0: print exactly "error: division by zero" and a newline to stderr. Print nothing to stdout. Exit 1.
- Unknown operation or wrong operand count: keep the argparse default error and its exit code 2.
```

**Decision.** Each outcome names its stream, its exact text, and its exit code. The format rule covers the three cases where Decimal output varies (exponents, trailing zeros, and negative zero). Exit code 1 marks a math error and exit code 2 marks a usage error, which matches the argparse convention for bad arguments. The split between 1 and 2 is my own choice. "The first invalid operand" removes doubt when both operands are invalid. Argparse keeps its own messages for unknown operations because those messages differ between Python versions, so the tests leave them unchecked.

> "Be specific about the desired output. A concise instruction might not guide the LLM enough or could be too generic. Providing specific details in the prompt (through system or context prompting) can help the model to focus on what’s relevant, improving the overall accuracy."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c01`

> "Ensuring the model outputs are in the correct format is essential when they are used by downstream applications that require specific formats."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Specify the output format", passage `ai-engineering-2024-ch-165-specify-the-output-format-c01`

> "A decimal number is immutable. It has a sign, coefficient digits, and an exponent. To preserve significance, the coefficient digits do not truncate trailing zeros. Decimals also include special values such as Infinity, -Infinity, and NaN. The standard also differentiates -0 from +0."

Source. Python documentation, decimal, section "decimal — Decimal fixed-point and floating-point arithmetic", https://docs.python.org/3/library/decimal.html

> "Normally, when you pass an invalid argument list to the parse_args() method of an ArgumentParser, it will print a message to sys.stderr and exit with a status code of 2."

Source. Python documentation, argparse, section "exit_on_error", https://docs.python.org/3/library/argparse.html

> "It’s much easier to find and diagnose the problem by crashing early, at the site of the problem."

Source. Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "4. Pragmatic Paranoia", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-07-4-pragmatic-paranoia-c06`


### 1.6 Tests

```text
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
```

**Decision.** The test table works as a set of input and output examples and as the acceptance suite at once. Each row names one scenario, and the names follow the `test_function_scenario` pattern. Every row targets one rule from the lines above. `add 0.1 0.2` checks Decimal use. `multiply 1.5 4` checks trailing zeros. `multiply -1 0` checks negative zero. `divide 2 3` checks precision and rounding. `divide 0 0` checks the zero divisor rule, because Decimal raises a different signal for it. Tests run `calc.py` in a subprocess with `sys.executable`, so they check the real command line and the same interpreter that runs the suite. The help test collapses whitespace because argparse wraps help text to the terminal width. I checked that argparse colour codes on Python 3.15 leave the help strings intact.

> "This method involves providing the model with one or more examples of the desired input-output pairs before presenting the actual prompt. This can help the model better understand the task and generate more accurate responses."

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "One-, few- and multi-shot prompts", https://cloud.google.com/discover/what-is-prompt-engineering

> "The most important best practice is to provide (one shot / few shot) examples within a prompt."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c01`

> "All tests begin by arranging the input data for the test; then the test causes the tested action to be performed. Finally, the test asserts that the output data from that action matches the expectation."

Source. Robert C. Mart, "Clean Craftsmanship: Disciplines, Standards, and Ethics" (2021), chapter "Chapter 8. Acceptance Tests", passage `clean-craftsmanship-disciplines-standards-and-ethics-2021-ch-66-chapter-8-acceptance-tests-c02`

> "These three elements can be specified in a variety of different ways, but the most easily approachable is a simple tabular format."

Source. Robert C. Mart, "Clean Craftsmanship: Disciplines, Standards, and Ethics" (2021), chapter "Chapter 8. Acceptance Tests", passage `clean-craftsmanship-disciplines-standards-and-ethics-2021-ch-66-chapter-8-acceptance-tests-c02`

> "There are usually several tests for a single function."

Source. Petri Silen, "Clean Code Principles And Patterns", chapter "6.1.1.3: Naming Conventions", passage `clean-code-principles-and-patterns-ch-224-6-1-1-3-naming-conventions-c01`

> "A test case is created by subclassing unittest.TestCase. The three individual tests are defined with methods whose names start with the letters test. This naming convention informs the test runner about which methods represent tests."

Source. Python documentation, unittest, section "Basic example", https://docs.python.org/3/library/unittest.html


The Phoenix and Taylor book makes the same point in its five principles. The passage carries empty link markup between some words, so I quote the clean part only.

> "These principles are not short-lived *tips* or *hacks* but are generally accepted conventions that are useful for working with any level of intelligence, biological or artificial."

Source. James Phoenix and Michael Taylor, "Prompt Engineering for Generative AI (for True Epub)" (2024), chapter "1. The Five Principles of Prompting", passage `prompt-engineering-for-generative-ai-for-true-epub-2024-ch-08-1-the-five-principles-of-prompting-c05`


### 1.7 Finish

```text
Finish
1. Run: /usr/bin/python3 -B -m unittest -v test_calc
2. If a test fails, fix calc.py, never the expected values, and run step 1 again.
3. Run: git add -A && git commit -m "calc: phase 1 base calculator"
4. Reply with exactly one line and nothing else:
PHASE 1 DONE tests=N exit=E
N is the number in the "Ran N tests" line and E is the exit code of the last step 1 run.
```

**Decision.** Four numbered steps fix the order. Step 1 names one verification command with the full interpreter path, so every run uses the same Python. `-B` stops Python from writing `__pycache__` files, which would otherwise land in the commit. Step 2 forbids editing the expected values, so a run cannot pass by rewriting its own oracle. Step 3 commits the work, because the retrieval server indexes only git-tracked files (the lead verified `src/retrieval/workspace-files.ts` uses `git ls-files --cached`). The fixed commit message lets the operator find the phase in `git log`. Step 4 fixes the final reply to one machine-readable line, which tells the operator when to send prompt 2 and keeps the session from ending in a long summary.

> "These tests become the *definition of done*. A feature is not complete until all its acceptance tests pass. And when all the acceptance tests pass, the feature is done."

Source. Robert C. Mart, "Clean Craftsmanship: Disciplines, Standards, and Ethics" (2021), chapter "Chapter 8. Acceptance Tests", passage `clean-craftsmanship-disciplines-standards-and-ethics-2021-ch-66-chapter-8-acceptance-tests-c02`

> "You avoid the problem of false delivery by creating an independent definition of “done.”"

Source. Robert C. Martin, "The Clean Coder: A Code of Conduct For Professional Programmers" (2011), chapter "Chapter 4 Coding", passage `the-clean-coder-a-code-of-conduct-for-professional-2011-ch-08-chapter-4-coding-c13`

> "People just aren’t as repeatable as computers are. Nor should we expect them to be. A shell script or program will execute the same instructions, in the same order, time after time."

Source. Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "9. Pragmatic Projects", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-12-9-pragmatic-projects-c12`

> "python -m unittest -v test_module"

Source. Python documentation, unittest, section "Command-Line Interface", https://docs.python.org/3/library/unittest.html

> "Break down complex tasks into smaller steps"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "4. Be specific:", https://cloud.google.com/discover/what-is-prompt-engineering

> "If the model tends to begin its response with preambles such as “Based on the content of this essay, I’d give it a score of...”, make explicit that you don’t want preambles."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Specify the output format", passage `ai-engineering-2024-ch-165-specify-the-output-format-c01`

> "Finally, you must ensure that the model actually stops!"

Source. John Berryman and Albert Ziegler, "Prompt Engineering for LLMs (for ​ ​)" (2023), chapter "The Anatomy of the Loop", passage `prompt-engineering-for-llms-for-2023-ch-54-the-anatomy-of-the-loop-c05`


## Prompt 2, line by line

### 2.1 Continuation and regression guard

```text
Extend the calculator you just built. Keep every existing behaviour, help string, and test unchanged, and keep all scope rules from the first task.
```

**Decision.** Prompt 2 arrives in the same session, so the phrase `the calculator you just built` points at the session history and at the files on disk. It names no file and no line, which makes the model locate the existing parser, dispatch, help text, and tests on its own. The user chose this design. "Keep every existing behaviour" turns the 11 phase 1 tests into a regression suite, and "keep all scope rules" carries the file allowlist and the bans forward without repeating them.

> "Designing prompts for multi-turn conversations allows users to engage in continuous and context-aware interactions with the AI model, enhancing the overall user experience."

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "Multi-turn conversations", https://cloud.google.com/discover/what-is-prompt-engineering

> "Once an acceptance test passes, it goes into the suite of tests that is run during the continuous build."

Source. Robert C. Mart, "Clean Craftsmanship: Disciplines, Standards, and Ethics" (2021), chapter "Chapter 8. Acceptance Tests", passage `clean-craftsmanship-disciplines-standards-and-ethics-2021-ch-66-chapter-8-acceptance-tests-c02`

> "Now, let’s look at the second criterion: the prompt must include all the information relevant to addressing the user’s problem."

Source. John Berryman and Albert Ziegler, "Prompt Engineering for LLMs (for ​ ​)" (2023), chapter "The Anatomy of the Loop", passage `prompt-engineering-for-llms-for-2023-ch-54-the-anatomy-of-the-loop-c05`


### 2.2 New operations

```text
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
```

**Decision.** The list gives the exact eight operations the user named, with their arity in the usage form and their exact help strings. One unary group and one binary operation force changes in the parser, the dispatch, and the help text. `log` means base 10 and `ln` means base e, and the help strings say so.

> "Quantify your requests whenever possible"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "4. Be specific:", https://cloud.google.com/discover/what-is-prompt-engineering

> "Prompts should be concise, clear, and easy to understand for both you and the model."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c01`


### 2.3 Shared rules

```text
Rules
- Operands use the existing validation, the existing invalid-number error, the existing decimal context, and the existing output format.
- Each result equals the exact mathematical value correctly rounded to 28 significant digits with ROUND_HALF_EVEN. Where decimal has no built-in function, compute with at least 10 extra digits and round once at the end. Never use float.
```

**Decision.** The first rule reuses phase 1 behaviour by reference, so the model has to read the existing code. The second rule defines precision as a mathematical target, the exact value correctly rounded to 28 digits. Decimal already meets this target for `sqrt`, `ln`, and `log10`. Decimal has no `sin`, `cos`, or `tan`, so the rule asks for guard digits and one final rounding. The ten guard digits are my own choice. With them, an ordinary Taylor series lands on the same 28 digits for the test inputs, which the Method section checked. "Never use float" blocks `math.sin` and similar shortcuts that would cap precision near 16 digits.

> "Return the natural (base e) logarithm of the operand. The result is correctly rounded using the ROUND_HALF_EVEN rounding mode."

Source. Python documentation, decimal, section "Decimal objects", https://docs.python.org/3/library/decimal.html

> "Return the base ten logarithm of the operand. The result is correctly rounded using the ROUND_HALF_EVEN rounding mode."

Source. Python documentation, decimal, section "Decimal objects", https://docs.python.org/3/library/decimal.html

> "Return the square root of the argument to full precision."

Source. Python documentation, decimal, section "Decimal objects", https://docs.python.org/3/library/decimal.html

> "Changed in version 3.3: The C module computes power() in terms of the correctly rounded exp() and ln() functions. The result is well-defined but only “almost always correctly rounded”."

Source. Python documentation, decimal, section "Context objects", https://docs.python.org/3/library/decimal.html

> "Try to state it clearly and unambiguously."

Source. Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "4. Pragmatic Paranoia", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-07-4-pragmatic-paranoia-c06`


The last Python quote shows that `power()` may miss correct rounding in rare cases. The pow test rows use `2 10`, `2 0.5`, `2 -2`, and `0 0`, where the reference output matched the correctly rounded value.

### 2.4 Special cases

```text
- Angles are in radians.
- pow 0 0 returns 1.
- factorial accepts whole numbers from 0 to 1000. 2.0 counts as the whole number 2.
- tan has no domain error, because no decimal number is an odd multiple of pi/2.
```

**Decision.** Radians match the user requirement. `pow 0 0` needs a rule because Decimal raises InvalidOperation for it, and I chose 1 to match what Python itself returns for `0 ** 0` with int and float. The factorial range of 0 to 1000 is my own choice. It keeps runtime bounded, and the largest result, 1000!, prints as one line of 2,568 digits. "2.0 counts as 2" settles how a whole number written with a decimal point behaves. The tan line states why tan needs no error. Pi is irrational, so no finite decimal equals an odd multiple of pi/2, and cos never reaches exactly zero for a valid input.

> "Explain, without ambiguity, what you want the model to do"

Source. Chip Huyen, "AI Engineering" (2024), chapter "Explain, without ambiguity, what you want the model to do", passage `ai-engineering-2024-ch-162-explain-without-ambiguity-what-you-want-the-model-to-do-c01`

> "If possible, use positive instructions: instead of telling the model what not to do, tell it what to do instead. This can avoid confusion and improve the accuracy of the output."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c02`


### 2.5 Domain errors

```text
- Domain errors print exactly this message and a newline to stderr, print nothing to stdout, and exit 1:
  sqrt with X < 0: "error: sqrt of negative number"
  log with X <= 0: "error: log of non-positive number"
  ln with X <= 0: "error: ln of non-positive number"
  factorial with X negative, not whole, or above 1000: "error: factorial needs a whole number from 0 to 1000"
  pow with X = 0 and Y < 0: "error: division by zero"
  pow with X < 0 and Y not whole: "error: complex result"
```

**Decision.** Each error case pairs a precise condition with an exact message. All domain errors share exit code 1 with division by zero from phase 1, so the exit code still means "math error". `pow 0 -1` reuses the phase 1 message because it is a division by zero. One factorial message covers negative, fractional, and too-large input, which keeps the list short and the rule simple. The message wording is my own choice.

No source in the library or the guide covers error message wording, so these strings follow my own rule of naming the operation and the broken condition.

### 2.6 Tests

```text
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
```

**Decision.** "Written the same way as the existing ones" makes the model read the phase 1 test file and reuse its helper or pattern. Success rows cover every new operation at least once, plus the exact cases `sqrt 16`, `log 1000`, `cos 0`, and `factorial 0`, which check that trailing zeros vanish after a built-in returns an exact result. The error rows match the six domain rules one to one, and factorial gets two rows (negative and fractional) as the user listed. The phase 2 total is 32 tests (11 from phase 1 and 21 new).

> "Provide a few examples of desired input-output pairs"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "3. Use few-shot prompting:", https://cloud.google.com/discover/what-is-prompt-engineering

> "the test method name should also contain a description of the specific scenario the test method tests"

Source. Petri Silen, "Clean Code Principles And Patterns", chapter "6.1.1.3: Naming Conventions", passage `clean-code-principles-and-patterns-ch-224-6-1-1-3-naming-conventions-c01`


### 2.7 Finish

```text
Finish
1. Run: /usr/bin/python3 -B -m unittest -v test_calc
2. If a test fails, fix the calculator, never the expected values, and run step 1 again.
3. Run: git add -A && git commit -m "calc: phase 2 scientific functions"
4. Reply with exactly one line and nothing else:
PHASE 2 DONE tests=N exit=E
N is the number in the "Ran N tests" line and E is the exit code of the last step 1 run.
```

**Decision.** Phase 2 repeats the phase 1 finish with its own commit message and reply prefix, so the operator can split the transcript and the usage data at the phase boundary. The sources for 1.7 apply unchanged.

> "When you change a model or model configuration, go back and keep experimenting with the previously used prompts."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c07`


## Run protocol

### Fixed conditions

- Every run uses the same machine, the same Claude Code version, the same Leverframe version, model `luna` at effort `low`, and `/usr/bin/python3`.
- Both arms use the same cache setting and the same ChatGPT Plan tool declaration mode, as the repository guide requires.
- No MCP server, plugin, setting, hook, or skill changes between arms. The retrieval registration is the only difference.
- Every session runs interactively. Nobody uses `claude -p`.

> "Use the **Preserve prefix** cache setting for both arms. For ChatGPT Plan, enable the append-only flag in both arms. Run the baseline without the MCP registration and retrieval with it. Start separate sessions, warm each independently using the same procedure, and alternate which arm runs first. Set `cacheIsolation` to `unknown` if you cannot rule out cache sharing between the arms."

Source. Leverframe repository, `docs/local-retrieval.md`, section "Run a paired pilot".

This pilot sends no warming requests in either arm, so both arms start from the same procedure.

### Run directories and arm order

The order is ABAB BABA, with A as retrieval and B as baseline. The user starts with run-1 to run-3. Runs 4 to 8 continue the same pattern if the user adds them later.

| Run | Directory | Arm |
| --- | --- | --- |
| 1 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-1` | A, retrieval |
| 2 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-2` | B, baseline |
| 3 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-3` | A, retrieval |
| 4 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-4` | B, baseline |
| 5 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-5` | B, baseline |
| 6 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-6` | A, retrieval |
| 7 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-7` | B, baseline |
| 8 | `/Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-8` | A, retrieval |

The alternation spreads drift in provider load and cache state over both arms. The pairing follows the paired difference design, with each consecutive A and B run forming one block.

> "The idea is to compare population means by comparing the differences between pairs of experimental units (objects, people, etc.) that were similar prior to the experiment."

Source. James T. McClave, Terry Sincich, "Statistic", chapter "Chapter 9 Inferences Based on Two Samples: Confidence Intervals and Tests of Hypotheses", passage `statistic-ch-16-chapter-9-inferences-based-on-two-samples-confidence-intervals-and-tests-of-hypotheses-c26`

> "The _effect_ of the river would _confound_ the experiment by giving an unfair advantage to fertilizer B"

Source. Douglas Gray, "Why Data Science Projects Fail; The Harsh Realities of Implementing AI and Analytics, without the Hype" (2024), chapter "_Introduction_", passage `why-data-science-projects-fail-the-harsh-realities-of-2024-ch-04-introduction-c158`


### Setup before each run

1. The lead creates the run directory as a git repository with one empty commit and a local git identity. The directory holds no other files.
2. The lead writes `isolation/settings-run-N.json` and `isolation/mcp-run-N.json` for each run. An A run's MCP file starts `leverframe retrieval serve --workspace <run directory>`, and a B run's file lists no server. Nobody registers MCP servers with `claude mcp add`, because the launch command loads only the run's file.

3. Record the Claude Code version (`claude --version`), the installed Leverframe version, the output of `/usr/bin/python3 --version`, and the output of `git log --oneline` in the run directory.

### Launch command

The lead verified these flags against Claude Code 2.1.325 (`claude --help` and the settings keys in the binary). Start each run from its own directory in a new terminal. Replace `N` with the run number.

```sh
cd /Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/runs/run-N
command claudeplus --bare \
  --settings /Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/isolation/settings-run-N.json \
  --strict-mcp-config --mcp-config /Users/michael/Development/projects/leverframe/experiments/retrieval-pilot/isolation/mcp-run-N.json \
  --disable-slash-commands --model luna --effort low --permission-mode acceptEdits
```

- `command claudeplus` skips the shell function that adds `--dangerously-skip-permissions`.
- `--bare` drops user hooks, plugins, auto-memory and CLAUDE.md discovery, so both arms get the same context.
- `--strict-mcp-config --mcp-config` loads only the run's MCP file. A runs load the retrieval server with `alwaysLoad`, and B runs load an empty server list.
- The settings file turns on the Bash sandbox with `failIfUnavailable` and without unsandboxed fallback. It denies Bash reads of `/Users/michael` except the run directory, and it blocks file-tool reads and writes outside the working directory. It also denies WebFetch and WebSearch.
- The Claude Code process and the retrieval server run outside the Bash sandbox, as the Claude Code sandboxing docs state. The file-tool rules and the server's `--workspace` scope keep them inside the run directory.

After the start, check `/status` for Luna at low effort and `/mcp` for the expected server list before you paste prompt 1.

### Session steps

1. Start one new session per run with the launch command. Never resume an earlier session.
2. Note the session id. Claude Code names the transcript file under `~/.claude/projects/` after it.
3. Record the UTC time as **prompt 1 start** with `date -u +%Y-%m-%dT%H:%M:%SZ`, then paste prompt 1 as one message.
4. Send nothing else. If a permission prompt appears, allow it once and count it.
5. When the line `PHASE 1 DONE tests=N exit=E` appears, record **prompt 1 finish**. Record **prompt 2 start** at once and paste prompt 2.
6. When the line `PHASE 2 DONE tests=N exit=E` appears, record **prompt 2 finish** and exit the session.
7. If a phase ends its turn without the fixed line, record the end of that turn as the phase finish and mark the phase "no final line". Send prompt 2 anyway, so every run has both phases. If a phase runs past 30 minutes, stop it and record "timeout". The 30-minute limit is my own choice.

### Acceptance checks per phase

Run these after the session ends. Check out each phase commit into a temporary worktree outside the run directories, so the checks never touch the session state.

1. A commit with the exact message `calc: phase 1 base calculator` (or `calc: phase 2 scientific functions`) exists.
2. `git ls-tree --name-only` on that commit lists exactly `calc.py` and `test_calc.py`.
3. `/usr/bin/python3 -B -m unittest -v test_calc` exits 0 and reports `Ran 11 tests` for phase 1 or `Ran 32 tests` for phase 2.
4. `test_calc.py` defines every test name from the phase table.
5. Every table row, run by hand against `calc.py`, produces the expected stdout, stderr, and exit code byte for byte. This check catches a run that changed its own expected values.
6. The final reply line matches the fixed format, and its N and E agree with check 3.

A phase succeeds when the verification command exits 0 and all six checks pass. Report phase 1 and phase 2 results separately.

### Usage records

- Split token usage and request counts at the four timestamps of each run.
- Record usage per request as `docs/local-retrieval.md` step 4 describes, with fresh input, cache-read input, cache-write input, and output.
- Record the number of tool calls per phase, the number of retrieval tool calls in A runs, the permission prompt count, and the session id.

> "Record final measured usage once per request. Use provider-measured uncached input for `freshInput`, cache-read input for `cacheReadInput`, and cache creation for `cacheWriteInput`."

Source. Leverframe repository, `docs/local-retrieval.md`, section "Run a paired pilot".

## Threats to validity

1. **Little for retrieval to find.** Phase 1 starts in an empty repository, and phase 2 works on two small files that the session already wrote and still holds in context. This pilot therefore mostly measures the cost of carrying the retrieval tool definitions, not the value of search.
2. **Phase 2 starts from different code.** Each run builds its own base in phase 1, so phase 2 edits code that differs between runs. The user chose this over a frozen base. Phase 1 and phase 2 results appear separately for that reason.
3. **Too few pairs.** Four pairs cannot pass the evaluator gate, which asks for at least 30 tasks. The four pairs also repeat one task instead of sampling 30 different tasks. Results stay descriptive.
> "Choose at least 30 coding tasks with fixed revisions, success checks, and a retry budget. Hold the harness, provider, route, model, and reasoning effort fixed. Evaluate each route independently."

Source. Leverframe repository, `docs/local-retrieval.md`, section "Run a paired pilot".

4. **Model nondeterminism.** The same prompt can produce different code, different tool use, and different token counts across runs. The prompts cannot set temperature or a seed, and this protocol sets neither.
> "Same input, different outputs: Giving the model the same prompt twice leads to two very different responses."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Inconsistency", passage `ai-engineering-2024-ch-80-inconsistency-c01`

> "Even if you fix all these variables, however, there’s no guarantee that your model will be consistent 100% of the time."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Inconsistency", passage `ai-engineering-2024-ch-80-inconsistency-c01`

> "Prompt outputs can differ across models, across sampling settings, and even across different versions of the same model. Moreover, even across identical prompts to the same model, small differences in output sentence formatting and word choice can occur."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c06`

> "(though note that if two tokens have the same highest predicted probability, depending on how tiebreaking is implemented you may not always get the same output with temperature 0)."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "LLM output configuration", passage `google-prompt-engineering-2025-ch-03-llm-output-configuration-c02`

5. **Time and cache effects.** Provider load and cache state drift during a session block. ABAB BABA balances order, but it cannot remove drift. If the operator cannot rule out cache sharing between arms, the evaluator input sets `cacheIsolation` to `unknown`.
6. **Operator effects.** Paste delay, permission prompts, and the gap between the phase 1 line and the prompt 2 paste add latency that the model did not cause. The protocol records each of them.
7. **Untested inputs.** The acceptance checks cover the table rows only. Overflow, sine of a huge angle, and factorials near 1000 stay outside the checks, and runs may differ there without failing.
8. **Interpreter drift.** `/usr/bin/python3` differs between machines (3.9.6 on the MacBook today). All eight runs use one machine.
9. **Unmeasured allowance.** The ChatGPT Plan weekly allowance stays unknown unless the operator can attribute it to each run.

## Sources

### Required sources

The Google Cloud guide, read in full from the downloaded HTML.

- Google Cloud, "Prompt engineering: overview and guide", last updated 05/04/2026, https://cloud.google.com/discover/what-is-prompt-engineering

Library passages, each read in full with `get_passage`.

#### Addy Osmani, "Beyond Vibe Coding (for True Epub)" (2025)

- Chapter "2. The Art of the Prompt: Communicating Effectively with AI", passage `beyond-vibe-coding-for-true-epub-2025-ch-04-2-the-art-of-the-prompt-communicating-effectively-with-ai-c15`

#### Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019)

- Chapter "1. A Pragmatic Philosophy", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-04-1-a-pragmatic-philosophy-c10`
- Chapter "4. Pragmatic Paranoia", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-07-4-pragmatic-paranoia-c06`
- Chapter "9. Pragmatic Projects", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-12-9-pragmatic-projects-c12`

#### Chip Huyen, "AI Engineering" (2024)

- Chapter "Specify the output format", passage `ai-engineering-2024-ch-165-specify-the-output-format-c01`
- Chapter "Explain, without ambiguity, what you want the model to do", passage `ai-engineering-2024-ch-162-explain-without-ambiguity-what-you-want-the-model-to-do-c01`
- Chapter "Inconsistency", passage `ai-engineering-2024-ch-80-inconsistency-c01`

#### Douglas Gray, "Why Data Science Projects Fail; The Harsh Realities of Implementing AI and Analytics, without the Hype" (2024)

- Chapter "_Introduction_", passage `why-data-science-projects-fail-the-harsh-realities-of-2024-ch-04-introduction-c158`

#### Hamel Husain, "A Practical Guide to Rapidly Improving AI Products (for True Epub)" (2025)

- Chapter "A Practical Guide to Rapidly Improving", passage `a-practical-guide-to-rapidly-improving-ai-products-for-true-2025-ch-01-a-practical-guide-to-rapidly-improving-c10`

#### James Phoenix and Michael Taylor, "Prompt Engineering for Generative AI (for True Epub)" (2024)

- Chapter "1. The Five Principles of Prompting", passage `prompt-engineering-for-generative-ai-for-true-epub-2024-ch-08-1-the-five-principles-of-prompting-c05`

#### James T. McClave, Terry Sincich, "Statistic"

- Chapter "Chapter 9 Inferences Based on Two Samples: Confidence Intervals and Tests of Hypotheses", passage `statistic-ch-16-chapter-9-inferences-based-on-two-samples-confidence-intervals-and-tests-of-hypotheses-c26`

#### John Berryman and Albert Ziegler, "Prompt Engineering for LLMs (for ​ ​)" (2023)

- Chapter "The Anatomy of the Loop", passage `prompt-engineering-for-llms-for-2023-ch-54-the-anatomy-of-the-loop-c05`

#### Lee Boonstra, "Google Prompt Engineering" (2025)

- Chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c02`
- Chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c01`
- Chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c07`
- Chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c06`
- Chapter "LLM output configuration", passage `google-prompt-engineering-2025-ch-03-llm-output-configuration-c02`

#### Petri Silen, "Clean Code Principles And Patterns"

- Chapter "6: Testing Principles", passage `clean-code-principles-and-patterns-ch-219-6-testing-principles-c60`
- Chapter "6.1.1.3: Naming Conventions", passage `clean-code-principles-and-patterns-ch-224-6-1-1-3-naming-conventions-c01`

#### Prompting Guide 101, "Gemini for Google Workplace" (2024)

- Chapter "The four main areas to consider when writing an effective prompt are:", passage `gemini-for-google-workplace-2024-ch-03-the-four-main-areas-to-consider-when-writing-an-effective-prompt-are-c01`

#### Robert C. Mart, "Clean Craftsmanship: Disciplines, Standards, and Ethics" (2021)

- Chapter "Chapter 8. Acceptance Tests", passage `clean-craftsmanship-disciplines-standards-and-ethics-2021-ch-66-chapter-8-acceptance-tests-c02`

#### Robert C. Martin, "The Clean Coder: A Code of Conduct For Professional Programmers" (2011)

- Chapter "Chapter 4 Coding", passage `the-clean-coder-a-code-of-conduct-for-professional-2011-ch-08-chapter-4-coding-c13`

### Supporting sources outside the required set

- Python documentation, `decimal`, https://docs.python.org/3/library/decimal.html
- Python documentation, `argparse`, https://docs.python.org/3/library/argparse.html
- Python documentation, `unittest`, https://docs.python.org/3/library/unittest.html
- Leverframe repository, `docs/local-retrieval.md`

### Searched without a usable passage

- "Mastering Python, Second Edition" (Rick van Hattem) and "Python All-in-One, 2nd Edition" returned no passage about argparse.
- "Test-Driven Development with Python" (Harry J.W. Percival) returned only a Selenium example, which this design does not need.
- "Write Great Code, Volume 3" (Randall Hyde) returned only table-of-contents pages for requirements specification.
- "Fluent Python" (Luciano Ramalho) returned no passage about Decimal or float precision.
- "Prompt Engineering for AI Systems" returned only a LangChain few-shot example.
- "The Lean Startup" and "Designing Large Language Model Applications" returned nothing for the queries I ran.

## Prompt 3

Prompt 3 lives in [prompt-3-leverframe.md](prompt-3-leverframe.md) (version 1, dated 2026-11-19, SHA-256 `b9b81f5e263c2980822011f9f9100ab4da16fba4249644fc17061648e516d8e5`). It runs in the three existing sessions of the first round, after the calculator work, so it starts from the largest context the pilot produces. The user chose this. Luna edits code only and runs no build or test. The pilot measures tokens and cache, not correctness, so the lead records `git diff --stat` per run to confirm that the runs did comparable work.

### Why this task

The first round gave Luna no reason to search, and the results file says so.

> "Luna never called the retrieval tools. This pilot therefore measures no retrieval benefit, only the cost of carrying the tool definitions."

Source. Leverframe repository, `docs/retrieval-pilot/results-2026-11-19.md`, section "Summary".

> "A greenfield calculator gives Luna no reason to search. Retrieval needs a task in a repository too large to read in a few commands."

Source. Leverframe repository, `docs/retrieval-pilot/results-2026-11-19.md`, section "What the next round changes".


Prompt 3 asks for one refactor that the model cannot finish without finding code. At commit 29074cd the project formats context window sizes twice, once in a private helper `formatContextWindow` in `src/ui.ts` (used by `formatModelCapabilities`) and once in an inline `contextLabel` closure in `src/http-proxy/index.ts` (inside `formatHttpProxyModelLines`). The two copies disagree at the edges. For 1,000,100 tokens the first prints `1.M` and the second prints `1M`. For 999,999 tokens both print `1000K`, and for 1,048,576 tokens both print `1.05M`. The prompt names the two exported functions and the new file, and it never names `ui.ts` or `http-proxy/index.ts`. The model has to locate both functions, find the formatting code inside them, and edit two existing files plus one new one. A correct run changes exactly 3 files.

> "Searching in code is the activity where you are looking through a code base, searching for a specific piece of information. This can be the precise location of a bug you need to address, all calls of a certain method, or the location in which a variable should be initialized."

Source. Felienne Hermans, "The Programmer's Brain" (2021), chapter "Part 4: On collaborating on code", passage `the-programmer-s-brain-2021-ch-13-part-4-on-collaborating-on-code-c02`

> "The alternative is to have the same thing expressed in two or more places. If you change one, you have to remember to change the others, or, like the alien computers, your program will be brought to its knees by a contradiction."

Source. Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "2. A Pragmatic Approach", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-05-2-a-pragmatic-approach-c04`


### What the retrieval tool can reach in this layout

I checked the tool code and the snapshot layout before I picked the target symbols. The server lists Git-tracked files with `git ls-files --cached`, drops every path with a part that starts with a dot, and runs an identifier search over at most 256 candidate paths in sorted order. It returns at most 5 locations and reads at most 20 lines per call.

> "const inventory = await git('ls-files', '--cached', '-z');"

Source. Leverframe repository at commit 29074cd, `src/retrieval/workspace-files.ts`, function `openWorkspace`.

> "const MAX_PATHS = 256;"

Source. Leverframe repository at commit 29074cd, `src/retrieval/workspace-retriever.ts`.


I rebuilt the run layout from `git archive 29074cd` without `tests/`, under `leverframe/`, next to `calc.py` and `test_calc.py`. That layout has 443 visible tracked paths, and the 256th is `leverframe/src/patch-publication.ts`.

| Path | Sorted position | Reachable by identifier search |
| --- | ---: | --- |
| `leverframe/src/favorites-picker.ts` (imports `formatModelCapabilities` from `./ui.js`) | 177 | yes |
| `leverframe/src/http-proxy/index.ts` (defines `formatHttpProxyModelLines`) | 190 | yes |
| `leverframe/src/patcher.ts` (calls `formatModelCapabilities`) | 283 | no |
| `leverframe/src/ui.ts` (defines `formatModelCapabilities`) | 435 | no, but a filename search for `ui.ts` finds it |

A search for `formatHttpProxyModelLines` lands on its definition. A search for `formatModelCapabilities` returns the import line in `favorites-picker.ts`, which names `./ui.js`, and a filename search for `ui.ts` then reaches the definition. The retrieval arm can therefore finish the task in a few tool calls, and the baseline arm can do the same with its normal search tools.

### 3.1 Task frame

```text
New task in the same directory. The folder leverframe/ holds a copy of a TypeScript project. Make one small change inside leverframe/src/ and nothing else. Do not run any build, install, or test command.
```

**Decision.** The first sentence tells the model that a new task starts in the same session, so it stops treating the calculator as the subject. It names the folder and the language and limits the change to `leverframe/src/`. The ban on build, install, and test commands follows the user decision that Luna edits only. It also keeps both arms free of sandbox and dependency effects, because the snapshot has no `node_modules`. The line names command types, not tools.

> "Always remember to include a verb or command as part of your task; this is the most important component of a prompt."

Source. Prompting Guide 101, "Gemini for Google Workplace" (2024), chapter "The four main areas to consider when writing an effective prompt are:", passage `gemini-for-google-workplace-2024-ch-03-the-four-main-areas-to-consider-when-writing-an-effective-prompt-are-c01`

> "Constraints are still valuable but in certain situations. To prevent the model from generating harmful or biased content or when a strict output format or style is needed."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c02`


### 3.2 Goal

```text
Goal
The project formats context window sizes for display in two places, inside the function formatModelCapabilities and inside the function formatHttpProxyModelLines. Each place has its own formatting code. Replace both with one shared function.
```

**Decision.** The goal names the two exported functions and leaves out their files. Naming functions instead of files fixes the target without giving away the location, and each name is one identifier that any search tool can match exactly. The sentence about two separate implementations tells the model what to look for inside each function.

> "It’s safer to either quote the code again or specifically name the function you want refactored."

Source. Addy Osmani, "Beyond Vibe Coding (for True Epub)" (2025), chapter "2. The Art of the Prompt: Communicating Effectively with AI", passage `beyond-vibe-coding-for-true-epub-2025-ch-04-2-the-art-of-the-prompt-communicating-effectively-with-ai-c26`

> "Reference specific sources or documents"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "2. Provide context and background information:", https://cloud.google.com/discover/what-is-prompt-engineering


### 3.3 The new function

```text
Change
1. Create leverframe/src/token-count.ts. It exports exactly one function:
   export function formatTokenCount(tokens: number): string
   For a non-negative integer tokens it returns:
   - below 1000: the integer in decimal digits. 999 gives "999".
   - from 1000 to 999999: tokens divided by 1000, rounded down to one decimal place, without a trailing ".0", followed by "K". 1000 gives "1K", 1500 gives "1.5K", 999999 gives "999.9K".
   - from 1000000 up: tokens divided by 1000000, rounded down to one decimal place, without a trailing ".0", followed by "M". 1048576 gives "1M", 1250000 gives "1.2M".
```

**Decision.** The prompt fixes the file path, the export name, and the signature, so every run creates the same file. Each of the three ranges gives its rule in words and then worked examples, which settle the edge cases (1000, 999999, 1048576). "Rounded down" removes the rollover to `1000K` that both old copies show at 999,999. Rounding down is my own choice, and it also makes the new output differ from both old copies at the edges, so a run that skips the shared function shows a different diff.

> "Provide a few examples of desired input-output pairs"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "3. Use few-shot prompting:", https://cloud.google.com/discover/what-is-prompt-engineering

> "Quantify your requests whenever possible"

Source. Google Cloud, "Prompt engineering: overview and guide" (last updated 05/04/2026), section "4. Be specific:", https://cloud.google.com/discover/what-is-prompt-engineering

> "Be specific about the desired output. A concise instruction might not guide the LLM enough or could be too generic."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c01`

> "As you experiment with a prompt, you might observe undesirable behaviors that require adjustments to the prompt to prevent them. For example, if the model outputs fractional scores (4.5) and you don’t want fractional scores, update your prompt to tell the model to output only integer scores."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Explain, without ambiguity, what you want the model to do", passage `ai-engineering-2024-ch-162-explain-without-ambiguity-what-you-want-the-model-to-do-c01`


### 3.4 Using the function in both places

```text
2. Change formatModelCapabilities and formatHttpProxyModelLines so that they format context window sizes only by calling formatTokenCount. Import it with a relative path that ends in .js, like the existing imports. Delete the formatting code they used before. Keep every other character of their output the same.
```

**Decision.** This step forces edits in two existing files that the model has to locate. "Only by calling" and "Delete the formatting code they used before" leave one implementation, so the old helper and the inline closure disappear. The import rule matches the project convention of relative ESM imports that end in `.js`, which removes one degree of freedom between runs. "Keep every other character" protects the rest of each output line.

> "If you want the model to be concise, tell it so. Long outputs are not only costly (model APIs charge per token) but they also increase latency."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Specify the output format", passage `ai-engineering-2024-ch-165-specify-the-output-format-c01`

> "Don’t spoil a perfectly good program by overembellishment and overrefinement."

Source. Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "1. A Pragmatic Philosophy", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-04-1-a-pragmatic-philosophy-c10`


### 3.5 Observable end state

```text
3. After the change, no file under leverframe/src/ contains the text toFixed(
```

**Decision.** At commit 29074cd the text `toFixed(` appears in `src/` only inside the two old formatters (4 lines in `src/ui.ts` and `src/http-proxy/index.ts`). The rule turns "delete the old code" into a state the lead can check with one search, and it nudges the model toward integer arithmetic for rounding down. The rule is my own choice.

> "In contrast, a binary pass/fail forces evaluators to make a clear judgment: did this output achieve its purpose or not?"

Source. Hamel Husain, "A Practical Guide to Rapidly Improving AI Products (for True Epub)" (2025), chapter "A Practical Guide to Rapidly Improving", passage `a-practical-guide-to-rapidly-improving-ai-products-for-true-2025-ch-01-a-practical-guide-to-rapidly-improving-c10`


### 3.6 Scope guard

```text
4. Change no other file and add no dependency.
```

**Decision.** The guard keeps the diff to the 3 files that the task needs, so `git diff --stat` stays comparable across runs. It forbids dependencies because the snapshot has no package installation.

> "Constraints are also useful to mention: performance constraints (“Optimize for O(n log n) or better”), compatibility constraints (“Must run on Python 3.8”), or library choices (“Use standard library only, no external dependencies”). These act like guardrails and ensure the AI doesn’t suggest something outside acceptable bounds."

Source. Addy Osmani, "Beyond Vibe Coding (for True Epub)" (2025), chapter "2. The Art of the Prompt: Communicating Effectively with AI", passage `beyond-vibe-coding-for-true-epub-2025-ch-04-2-the-art-of-the-prompt-communicating-effectively-with-ai-c15`


### 3.7 Finish

```text
Finish
1. Run: git add -A && git commit -m "calc: phase 3 leverframe change"
2. Reply with exactly one line and nothing else:
PHASE 3 DONE files=N
N is the number of files that the commit adds or changes.
```

**Decision.** The commit puts the change into Git history, which gives the lead a fixed point for `git diff --stat` and lets the retrieval server see the new file in later searches. The commit message continues the `calc: phase N` pattern of prompts 1 and 2. The final line drops the test count, because Luna runs no tests, and reports the number of files instead. The lead compares that number with `git diff --stat`. A correct run reports `files=3`.

> "Finally, you must ensure that the model actually stops!"

Source. John Berryman and Albert Ziegler, "Prompt Engineering for LLMs (for ​ ​)" (2023), chapter "The Anatomy of the Loop", passage `prompt-engineering-for-llms-for-2023-ch-54-the-anatomy-of-the-loop-c05`

> "If the model tends to begin its response with preambles such as “Based on the content of this essay, I’d give it a score of...”, make explicit that you don’t want preambles."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Specify the output format", passage `ai-engineering-2024-ch-165-specify-the-output-format-c01`


### Prompt 3 run protocol

1. **Sessions.** Prompt 3 goes into the three existing sessions of round one, `experiments/retrieval-pilot/runs/run-1` to `run-3`. Run 1 and run 3 are arm A (retrieval) and run 2 is arm B (baseline). Each session receives prompt 3 only, and nobody sends another message before the final line.
2. **Snapshot.** Before prompt 3, the lead copies Leverframe at commit 29074cd into each run directory as `leverframe/` with `git archive`, without `tests/` and without `.git`, and commits it with the message `pilot: add leverframe snapshot`. The same archive goes into every run. The retrieval server calls `git ls-files` on every search, so the running server sees the committed snapshot without a restart.
3. **Timestamps.** The lead records the UTC time of the prompt 3 paste and of the `PHASE 3 DONE files=N` line. Token usage for phase 3 is every Luna request between those two times for that session id.
4. **Optional fourth run.** A fourth run in arm B would balance the arms at two each. It needs a new session that has no calculator history, so its context differs from runs 1 to 3. Report it apart from the other three if the lead adds it.
5. **Records per run.** The lead records the phase 3 requests, input, cached input, fresh input, output, cache-read share, tool calls by type (including retrieval calls in A runs), approvals, the gap since the phase 2 finish, and `git diff --stat HEAD~1` after the phase 3 commit.

> "document your prompt attempts in full detail so you can learn over time what went well and what did not."

Source. Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c06`

> "The idea is to compare population means by comparing the differences between pairs of experimental units (objects, people, etc.) that were similar prior to the experiment."

Source. James T. McClave, Terry Sincich, "Statistic", chapter "Chapter 9 Inferences Based on Two Samples: Confidence Intervals and Tests of Hypotheses", passage `statistic-ch-16-chapter-9-inferences-based-on-two-samples-confidence-intervals-and-tests-of-hypotheses-c26`


### Prompt 3 threats to validity

1. **No correctness measure.** The user dropped the reference check, so a run that edits less or edits wrongly can also look cheaper. `git diff --stat` shows only file and line counts.
2. **Large and uneven starting context.** Each session carries its own calculator history from round one, so the cached prefix differs slightly between runs. The time since phase 2 also differs, so provider caches may have expired in some sessions and not in others. The lead records the gap.
3. **Tool reach.** The identifier search covers only the first 256 sorted paths, so `ui.ts` stays out of reach of an identifier search. The retrieval arm needs a filename search to get there, and a model that does not try one falls back to its normal tools.
4. **Extra instructions in the snapshot.** `git archive` includes `leverframe/CLAUDE.md` and `leverframe/.claude/`. Claude Code can load a subdirectory CLAUDE.md when the model works in that folder, which would add the project rules about GitNexus and Caliber to the context in both arms. The lead can leave both out of the archive to remove this effect.
> "Subdirectory CLAUDE.md files apply when Claude works in those directories."

Source. Written by Claude Code, following instructions by Vladimir Korostyshevskiy, "Claude Code: The Definitive Guide to Agentic Development" (2026), chapter "The Always-On File", passage `claude-code-the-definitive-guide-to-agentic-development-2026-ch-37-the-always-on-file-c01`

5. **Tool definitions still cost tokens.** The retrieval arm carries two extra tool definitions on every request, whether or not the model calls them.
> "Adding tools also means increasing tool descriptions, which might not fit into a model’s context."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Tool selection", passage `ai-engineering-2024-ch-214-tool-selection-c01`

6. **Unbalanced arms and nondeterminism.** Three runs give two A runs and one B run, and the same prompt can lead to different searches and edits.
> "Same input, different outputs: Giving the model the same prompt twice leads to two very different responses."

Source. Chip Huyen, "AI Engineering" (2024), chapter "Inconsistency", passage `ai-engineering-2024-ch-80-inconsistency-c01`

7. **Order and time effects.** If the lead sends prompt 3 to all three sessions at once, as in round one, provider load hits all of them alike, but drift during the run stays uncontrolled.
> "The _effect_ of the river would _confound_ the experiment by giving an unfair advantage to fertilizer B"

Source. Douglas Gray, "Why Data Science Projects Fail; The Harsh Realities of Implementing AI and Analytics, without the Hype" (2024), chapter "_Introduction_", passage `why-data-science-projects-fail-the-harsh-realities-of-2024-ch-04-introduction-c158`


### Prompt 3 sources

I read every library passage below in full with `get_passage` for this section. The Google guide quotes come from the same full read of the downloaded HTML as the earlier sections.

#### Google prompting guides in the library

- Prompting Guide 101, "Gemini for Google Workplace" (2024), chapter "The four main areas to consider when writing an effective prompt are:", passage `gemini-for-google-workplace-2024-ch-03-the-four-main-areas-to-consider-when-writing-an-effective-prompt-are-c01`
- Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c02`
- Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c01`
- Lee Boonstra, "Google Prompt Engineering" (2025), chapter "Best Practices", passage `google-prompt-engineering-2025-ch-05-best-practices-c06`

#### Other prompt writing books

- Addy Osmani, "Beyond Vibe Coding (for True Epub)" (2025), chapter "2. The Art of the Prompt: Communicating Effectively with AI", passage `beyond-vibe-coding-for-true-epub-2025-ch-04-2-the-art-of-the-prompt-communicating-effectively-with-ai-c26`
- Chip Huyen, "AI Engineering" (2024), chapter "Explain, without ambiguity, what you want the model to do", passage `ai-engineering-2024-ch-162-explain-without-ambiguity-what-you-want-the-model-to-do-c01`
- Chip Huyen, "AI Engineering" (2024), chapter "Specify the output format", passage `ai-engineering-2024-ch-165-specify-the-output-format-c01`
- Hamel Husain, "A Practical Guide to Rapidly Improving AI Products (for True Epub)" (2025), chapter "A Practical Guide to Rapidly Improving", passage `a-practical-guide-to-rapidly-improving-ai-products-for-true-2025-ch-01-a-practical-guide-to-rapidly-improving-c10`
- Addy Osmani, "Beyond Vibe Coding (for True Epub)" (2025), chapter "2. The Art of the Prompt: Communicating Effectively with AI", passage `beyond-vibe-coding-for-true-epub-2025-ch-04-2-the-art-of-the-prompt-communicating-effectively-with-ai-c15`
- John Berryman and Albert Ziegler, "Prompt Engineering for LLMs (for ​ ​)" (2023), chapter "The Anatomy of the Loop", passage `prompt-engineering-for-llms-for-2023-ch-54-the-anatomy-of-the-loop-c05`

#### Agents, tools, and model behaviour

- Written by Claude Code, following instructions by Vladimir Korostyshevskiy, "Claude Code: The Definitive Guide to Agentic Development" (2026), chapter "The Always-On File", passage `claude-code-the-definitive-guide-to-agentic-development-2026-ch-37-the-always-on-file-c01`
- Chip Huyen, "AI Engineering" (2024), chapter "Tool selection", passage `ai-engineering-2024-ch-214-tool-selection-c01`
- Chip Huyen, "AI Engineering" (2024), chapter "Inconsistency", passage `ai-engineering-2024-ch-80-inconsistency-c01`

#### Code and search

- Felienne Hermans, "The Programmer's Brain" (2021), chapter "Part 4: On collaborating on code", passage `the-programmer-s-brain-2021-ch-13-part-4-on-collaborating-on-code-c02`
- Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "2. A Pragmatic Approach", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-05-2-a-pragmatic-approach-c04`
- Andrew Hunt and David Thomas, "The Pragmatic Programmer: your journey to mastery, 20th Anniversary Edition, 2nd Edition" (2019), chapter "1. A Pragmatic Philosophy", passage `the-pragmatic-programmer-your-journey-to-mastery-20th-2019-ch-04-1-a-pragmatic-philosophy-c10`

#### Experiment design

- James T. McClave, Terry Sincich, "Statistic", chapter "Chapter 9 Inferences Based on Two Samples: Confidence Intervals and Tests of Hypotheses", passage `statistic-ch-16-chapter-9-inferences-based-on-two-samples-confidence-intervals-and-tests-of-hypotheses-c26`
- Douglas Gray, "Why Data Science Projects Fail; The Harsh Realities of Implementing AI and Analytics, without the Hype" (2024), chapter "_Introduction_", passage `why-data-science-projects-fail-the-harsh-realities-of-2024-ch-04-introduction-c158`

#### Web and repository

- Google Cloud, "Prompt engineering: overview and guide", https://cloud.google.com/discover/what-is-prompt-engineering
- Leverframe repository, `docs/retrieval-pilot/results-2026-11-19.md`, `src/retrieval/workspace-files.ts`, and `src/retrieval/workspace-retriever.ts` at commit 29074cd
