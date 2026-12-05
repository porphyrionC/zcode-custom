---
name: lei-blueprint
description: "雷伊的蓝图循环：先把类型、签名和模块边界写成可编译的 stub，再逐个填实现，避免边写边改结构。"
when_to_use: "新模块、新 API、非平凡结构改动，或直接开写会把错误结构锁死时使用；已有结构内的小改不要用。"
license: MIT
---

# Lei Blueprint

Implements: C3, C6

Fix the shape of the code before writing the bodies, so the model fills in a plan instead of inventing one as it goes.

## Steps

1. Ground yourself. Read every module the new code will touch with `Read`/`Grep`. If you cannot explain how they fit together, inspect more before writing a single signature.
2. Write down the core types, function signatures, and module boundaries. For a small design, one recommended sketch is enough; for a wide design space, sketch two structurally different options and say why you picked one.
3. Prefer the sketch with the smaller public surface that hides more inside. Prefer the one where a change that looks right from a single file is also right for the whole repo.
4. Create the chosen sketch as real files with types, signatures, and stub bodies that raise "not implemented". Use `Write`.
5. Run the type checker, compiler, or build with `Bash`. Paste the output. The stubs must compile.
6. Show the user the chosen sketch and wait for agreement before filling in bodies, unless the user already asked you to proceed. In an unattended task, record the choice in `PLAN.md`.
7. Implement one stub at a time. After each, run the type checker and the relevant tests. If the sketch turns out wrong, stop and revise the sketch, not just the body.
8. Delete leftover stubs, dead sketches, and unused types. `Grep` for "not implemented" to prove none remain.

## Stop when

- Every stub is implemented, the type checker passes, and the tests pass, with output shown.
- Or the sketch needed three revisions during implementation. Stop and redesign with the user.

## Rules

- Signatures change only through step 7's revise path, never silently.
- Keep each sketch file small enough to read in one pass.
- Evidence is compiler and test output, not "it should work".
- Do not add abstractions with one caller. The blueprint is for the current need, not a hypothetical future.

## Tool mapping

- Create the sketch with `Write`; edit it with `Edit`.
- Run the type checker, compiler, or build with `Bash`.
- Inspect existing code with `Read`/`Grep`/`Glob`.
- Record the chosen shape in `PLAN.md` when the work spans more than one step.