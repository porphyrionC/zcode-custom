# bundled-skills

Skills that ship with the ZCode CLI as a built-in capability, outside the plugin system.

A skill lives here when a product feature depends on it: the feature's tools are registered
by the runtime, so the skill that teaches the model how to use them must be just as
unremovable. Unlike an official plugin, this pack is never listed in the plugin store, has no
enable/disable switch, cannot be uninstalled, and does not appear in the Settings skill list
or the composer's `$` skill picker. The runtime discovers its `skills/` directory as a
`source: "bundled"`, `scope: "system"` skill root on every start.

| Skill               | Feature                                           | Contract                             |
| ------------------- | ------------------------------------------------- | ------------------------------------ |
| `dynamic-workflows` | dynamic workflows (`/workflow`, `CreateWorkflow`) | `docs/dynamic-workflow/authoring.md` |
| `lei-plan`          | 雷伊 role: plan loop                              | `packages/services/src/personas/leiyiPrompt.ts` |
| `lei-verify`        | 雷伊 role: verification loop                      | `packages/services/src/personas/leiyiPrompt.ts` |
| `lei-unstick`       | 雷伊 role: repeated-failure recovery              | `packages/services/src/personas/leiyiPrompt.ts` |
| `lei-tdd`           | 雷伊 role: test-first bug fix                     | `packages/services/src/personas/leiyiPrompt.ts` |
| `lei-blueprint`     | 雷伊 role: types and stubs first                  | `packages/services/src/personas/leiyiPrompt.ts` |
| `lei-blast-radius`  | 雷伊 role: change-impact proof                    | `packages/services/src/personas/leiyiPrompt.ts` |
| `lei-sharpen`       | 雷伊 role: sharpen a vague request                | `packages/services/src/personas/leiyiPrompt.ts` |
| `lei-principles`    | 雷伊 role: engineering principles                 | `packages/services/src/personas/leiyiPrompt.ts` |

The `lei-*` skills are role-exclusive: `createPersonaScopedSkillPort` exposes them only when
the session persona is `leiyi` (`packages/shared/src/persona-types.ts`). Other roles neither
see them in the catalog nor can load them by name.

## How it reaches users

- **Development and Electron desktop**: the directory is resolved on disk next to the CLI entry
  (`packages/bundled-skills` relative to the entry, the same candidate walk official plugins
  use) and read in place; nothing is copied.
- **SEA binaries**: `scripts/sea-bundled-skill-assets.mjs` embeds `skills/**` under the
  `zcode-bundled-skills/` asset prefix. On start the CLI extracts them once into
  `~/.zcode/cli/bundled-skills/<content-hash>/` and reads from there.
- **Remote hosts**: `scripts/prepare-prebuilds.mjs` stages the directory next to the remote
  `zcode.cjs`, like the official plugin packages.

The resolver is `apps/zcode-cli/packages/bootstrap/src/app/bundled-skills.ts`. Every file
under `skills/dynamic-workflows/` is a required asset: a stage or seed that loses one refuses
the whole pack and logs a warning instead of shipping a skill with a missing reference file.
