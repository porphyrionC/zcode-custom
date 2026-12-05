---
name: lei-plan
description: "雷伊的计划循环：把多文件或范围不清的改动拆成带验收检查的编号计划，自我批判一次后逐步执行。"
when_to_use: "任务超过一个文件、范围不清、或以前漏过步骤时使用；单文件、需求明确、检查便宜的小改不要用。"
license: MIT
---

# Lei Plan

Implements: C3, C6

Plan before coding, check the plan once, then build one verified step at a time.

## Steps

1. Restate the goal in one sentence. List the files and commands you expect to touch. Read those files before you plan; do not plan from memory.
2. Write a numbered plan. Each step gets one action and one acceptance check that a command or direct observation can confirm, for example "`npm test -- auth` passes" or "`GET /health` returns 200". Keep each step small enough to verify in one diff.
3. Write the plan to `PLAN.md` with `Write` so later steps and a compacted context can read it. Use `Read`/`Edit` to update it; do not create a second plan file.
4. Critique the plan once in a fresh pass. Reread only the goal and the plan, as a reviewer who did not write it. Answer three questions:
   - Which step is missing: setup, migration, config, tests, or cleanup?
   - Which assumption has not been checked against the code or docs?
   - Is there a simpler path that reaches the same goal with fewer steps?
5. Revise the plan. Check each risky assumption now with `Read`, `Grep`, or `Bash`. Do not carry it forward as a guess.
6. Execute step 1 only. Run its acceptance check and read the real output. Use `lei-verify` when the check fails.
7. Mark the step done in `PLAN.md` with the command and result. Then move to the next step.
8. If a step shows that the plan is wrong, stop and revise the remaining steps before continuing. Do not improvise around it.

## Stop when

- Every step is marked done, its check passed, and the original goal holds when you check it end to end.
- You have done two critique rounds. A third almost never finds anything new; execute.
- A step fails its check twice in a row. Switch to `lei-unstick`.

## Rules

- No step without a check. "Looks right" is not a check.
- Do one step per diff. Do not batch steps to save time.
- Do not add steps the goal does not need.
- Keep the plan short: about 3-10 steps. Split bigger work into separate plans.
- For a one-file, clear, cheap-to-check change, do not load this skill. Make the smallest edit and run `lei-verify`.

## Tool mapping

- Write the plan with `Write`; update it with `Edit`; read it with `Read`.
- Run checks with `Bash`. Use `Read`/`Grep`/`Glob` for inspection, not shell replacements.
- Track multi-step state with `TodoWrite` only when the plan is actually multi-step.