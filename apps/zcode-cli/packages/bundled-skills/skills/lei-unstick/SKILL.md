---
name: lei-unstick
description: "雷伊的解困循环：同一失败出现两次后，停止试同构修复，写出共同假设，用探针验证，再换三种不同方案。"
when_to_use: "同一个错误或错误行为在两次修复后仍然出现，或发现自己正在反复微调同一个想法时使用。"
license: MIT
---

# Lei Unstick

Implements: C5

When two fixes fail the same way, the problem is usually a wrong belief, not a wrong edit. Find that belief and test it.

## Steps

1. Stop editing. Do not try a third variation of the same fix.
2. Write down each failed attempt in one line: what you changed and what happened. Include the exact error text.
3. Write the assumption that all of those attempts shared. Typical examples: "this file is the one that runs", "the config is loaded", "the function receives a string", "the cache is cleared", "the error comes from my code". Name one, in one sentence.
4. Test that assumption directly with the cheapest probe that gives a yes or no answer: a print statement, a log line, a `which` or `--version`, a `grep` for the real call site, a minimal script, or the docs for the exact installed version. Paste the result.
5. If the assumption is false, you have found the real problem. Plan the fix from the new fact.
6. If the assumption holds, list three different approaches. "Different" means another mechanism, library, layer, or data path, not a tweak of the same edit. Give each one a line on cost and risk.
7. Pick one approach and say why in one sentence.
8. Restart from a clean state if the failed attempts left debris: revert only your own changes with `git stash` or `git checkout -- <files>`, then apply only the chosen approach.
9. Record the false assumption or the chosen approach in `PLAN.md` so a later step does not repeat the attempts.
10. Return to `lei-verify` with the new approach.

## Stop when

- The probe explains the failure, or the new approach passes its check.
- Two rounds of this skill have failed. Stop and report to the user: the attempts, the assumptions you tested, and the evidence. Ask for direction.

## Rules

- Do not repeat a fix that has already failed, even with small changes.
- Evidence beats reasoning. If a probe takes a minute, run it.
- Keep the failed-attempt list; it is the most useful part of the report.
- Use a clean state before a new approach so old edits cannot hide the result.
- Do not delegate this loop to a subagent. This role is single-agent.

## Tool mapping

- Run probes and tests with `Bash`.
- Read source and errors with `Read`/`Grep`.
- Record attempts and assumptions in `PLAN.md` with `Write`/`Edit`, or in `TodoWrite` when the work is multi-step.