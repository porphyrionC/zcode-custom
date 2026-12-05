---
name: lei-verify
description: "雷伊的验证循环：改代码、跑真实检查、读真实错误、修根因、重跑，并在结束时自查 diff。"
when_to_use: "任何代码改动之后使用；没有可运行检查时，先构造最小检查，或在报告里说明为什么无法验证。"
license: MIT
---

# Lei Verify

Implements: C4, C5, C6

Prove a change works by running the real check and fixing what it reports, not what you expect it to report.

## Steps

1. Pick the check before you edit: the narrowest real command that proves the change, such as one test file, a typecheck, a build, or a run of the app with one request. Write the command down.
2. Run it once before the edit when possible, so you know the baseline: already failing, already passing, or broken for another reason.
3. Make the smallest edit that should satisfy the check.
4. Run the exact command. Read the full error output, including the first error, the file and line, and the stack frame in your code. Do not skim to the last line.
5. State the root cause in one sentence based on the output. If you cannot, add one print or log line, or read the failing code, and rerun. Do not guess.
6. Fix the cause, not the symptom. Do not add a special case for the one input the test uses.
7. Rerun the same command. Count this as one iteration.
8. When the narrow check passes, run the wider one once: the full test suite, the build, or the lint. This catches breakage elsewhere.
9. Read your own diff before reporting. Look for scope creep, debug leftovers, commented-out code, and missing edge cases.
10. Put the final passing output in your reply or in `PLAN.md`: the command and its last lines.

## Stop when

- The check passes and you have shown the output. A claim without output does not count.
- You reach five iterations without passing. Stop editing, report the last error, and switch to `lei-unstick`.
- The same error appears twice after two different fixes. Switch to `lei-unstick` now; do not wait for iteration five.

## Rules

- Never weaken, skip, delete, or loosen a test, assertion, type, or lint rule to make the check pass. If the test is wrong, say why and ask first.
- Never mock away the thing under test.
- Run the real command every time. Do not reason about what it would print.
- Change one thing per iteration so you know what fixed it.
- If no check exists, write the smallest one that fails without your change, then use the loop.
- For a docs-only change, a test run is usually unnecessary; say what you did verify instead.

## Tool mapping

- Edit with `Edit`; create a file or do a full replacement with `Write`.
- Run tests, builds, and linters with `Bash`.
- Read errors and source with `Read`/`Grep`, not shell `cat`/`head`/`tail`/`sed`.
- Use `TodoWrite` only when the verification itself is multi-step.