import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createNodeSkillAdapter } from "@zcode/adapters/skills";
import { LEIYI_SKILL_NAMES } from "@zcode/shared";

const skillsRoot = fileURLToPath(new URL("../../bundled-skills/skills", import.meta.url));

function readSkill(name: string): string {
  return readFileSync(join(skillsRoot, name, "SKILL.md"), "utf-8");
}

describe("Leiyi bundled skill pack", () => {
  it("ships every declared skill with a name, description, and when_to_use", () => {
    for (const name of LEIYI_SKILL_NAMES) {
      const raw = readSkill(name);
      expect(raw, name).toContain(`name: ${name}`);
      expect(raw, name).toMatch(/^description:\s*.+$/m);
      expect(raw, name).toMatch(/^when_to_use:\s*.+$/m);
      expect(raw, name).toContain("Implements: C");
    }
  });

  it("uses Luna Code tool names instead of external harness aliases", () => {
    const forbidden = [
      "`run_code`",
      "`subagent`",
      "`subagent_fork`",
      "`todo_write`",
      "`ask_user_question`",
    ];
    for (const name of LEIYI_SKILL_NAMES) {
      const raw = readSkill(name);
      for (const token of forbidden) {
        expect(raw, `${name} must not reference ${token}`).not.toContain(token);
      }
    }
  });

  it("keeps each skill small enough to survive compaction", () => {
    for (const name of LEIYI_SKILL_NAMES) {
      expect(Buffer.byteLength(readSkill(name), "utf8"), name).toBeLessThan(8_192);
    }
  });

  it("is discoverable as a bundled system root with parsed frontmatter", async () => {
    const adapter = createNodeSkillAdapter({
      extraResolvedRoots: [
        {
          path: skillsRoot,
          priority: 1_000_000,
          scope: "system",
          source: "bundled",
        },
      ],
    });
    const outcome = await adapter.discoverSkills({ workingDirectory: skillsRoot });
    const names = outcome.skills.map((skill) => skill.name);
    for (const name of LEIYI_SKILL_NAMES) {
      expect(names).toContain(name);
    }
    const plan = outcome.skills.find((skill) => skill.name === "lei-plan");
    expect(plan?.whenToUse).toContain("超过一个文件");
    expect(plan?.source).toBe("bundled");
  });
});