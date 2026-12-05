---
name: lei-tdd
description: "雷伊的测试驱动修复：先写一个因正确原因失败的测试，再做最小修复，让 bug 变成可执行的证明。"
when_to_use: "bug 有便宜的本地测试目标、用户要求回归测试，或修复行为可以稳定复现时使用；重环境、重 UI、无法稳定复现时不要硬套。"
license: MIT
---

# Lei TDD

Implements: C4, C6

Make the bug executable before touching production code, so the fix is proven, not claimed.

## Steps

1. Pin down the bug: expected behavior, actual behavior, the code path, and the smallest way to reproduce it.
2. Find the nearest existing test style for that code path. Use it. Do not build a new harness just for this.
3. Write the smallest test that would have caught the bug. It checks intended behavior, not the current implementation.
4. Run it with `Bash`. Show the output. It must fail, and fail for the bug, not for a typo or missing import. If not, fix the test first.
5. Make the smallest production change that gives the intended behavior without breaking nearby contracts.
6. Run the new test and the surrounding suite. Show the output.
7. If a clean test is impractical (heavy setup, brittle mocks, production-only state), use the closest runnable check instead: a script, a repro command, or a log check. Say why you skipped the test.

## Stop when

- The new test failed before the fix and passes after it, both shown with output, and the surrounding suite passes.
- Or after three fix attempts the test still fails. Stop, report what you learned, and run `lei-unstick`.

## Rules

- Never edit a test to match a wrong implementation.
- Do not weaken existing assertions without a clear, stated reason.
- No test beats a bad test: one that mostly tests mocks, depends on timing, or would be deleted right after.
- Test behavior, not internals, so the test survives refactors.
- Do not delegate the test design to a subagent. This role is single-agent.

## Tool mapping

- Write or edit the test with `Write`/`Edit`.
- Run it with `Bash`; read failures with `Read`/`Grep`.
- Keep the test scope narrow unless the surrounding suite is cheap enough to run in the same step.