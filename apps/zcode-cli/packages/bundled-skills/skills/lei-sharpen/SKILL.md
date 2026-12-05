---
name: lei-sharpen
description: "雷伊的开工前锐化：复述目标、把任务做深而不是做大、重写 prompt，并列出需要用户拍板的开放选择。"
when_to_use: "需求模糊、风险高、或直接开工会做错方向时使用；指令已经明确时不要用。"
license: MIT
---

# Lei Sharpen

Implements: C2, C3

A sharper prompt saves more tokens than any loop. Fix the ask before doing the work.

## Steps

1. Restate, in your own words, what the user wants and the problem behind it. Keep it to three sentences. If you cannot, ask one question with `AskUserQuestion`.
2. Deepen the task:
   - What would a top professional do here that the user did not ask for?
   - What raw material would they start from, instead of a summary?
   - What methods and tools would they use?
   - What outside check, not you or the user, would show the result is right? Name a command, test, metric, or source.
3. Rewrite the prompt to ask for exactly that. Keep it no bigger in scope. Leave choices that belong to the user open and list them.
4. Optional self-critique: reread the rewritten prompt as a reviewer. Find one missing constraint, one unchecked assumption, and one simpler path. Keep only what changes the work.
5. Present the restatement, the rewritten prompt, and the open choices. If the user already gave a clear instruction, skip the rewrite and proceed.

## Stop when

- The user accepts or edits the rewritten prompt.
- Or the instruction was already clear enough to act on; say so and start the work.

## Rules

- Deeper, not bigger. Do not add features or scope.
- Do not implement during this skill. Sharpen the ask first.
- A finding without evidence is an opinion. Leave it out.
- Do not spawn subagents to attack the plan. This role is single-agent; use a fresh self-critique pass instead.

## Tool mapping

- Read the project context with `Read`/`Grep`/`Glob` when the ask depends on it.
- Ask the user with `AskUserQuestion`: 1-4 questions, each with 2-4 concrete options and the recommendation first.
- Record the final goal and constraints in `PLAN.md` only when the work is multi-step.