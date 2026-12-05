import { describe, expect, it } from "vitest";
import type {
  SkillContent,
  SkillLoadOutcome,
  SkillMetadata,
  SkillOperationOptions,
  SkillPort,
} from "@zcode/contracts";
import { createPersonaScopedSkillPort } from "../src/runtime/helpers/persona-skill-scope.js";

function metadata(name: string): SkillMetadata {
  return {
    name,
    description: `${name} description`,
    path: `/workspace/skills/${name}/SKILL.md`,
    directory: `/workspace/skills/${name}`,
    rootPath: "/workspace/skills",
    scope: "system",
    source: "bundled",
    safeToAutoLoad: true,
    frontmatterKeys: ["name", "description"],
  };
}

class FakeSkillPort implements SkillPort {
  constructor(private readonly skills: SkillMetadata[]) {}

  async discoverSkills(
    _request: Parameters<SkillPort["discoverSkills"]>[0],
    _options?: SkillOperationOptions,
  ): Promise<SkillLoadOutcome> {
    return {
      skills: this.skills,
      diagnostics: [],
      totalDiscovered: this.skills.length,
    };
  }

  async loadSkill(
    request: Parameters<SkillPort["loadSkill"]>[0],
    _options?: SkillOperationOptions,
  ): Promise<SkillContent> {
    const found = this.skills.find((skill) => skill.name === request.name);
    if (!found) throw new Error(`Skill not found: ${request.name}`);
    return {
      metadata: found,
      content: `# ${found.name}`,
      baseDirectory: found.directory,
      bytesRead: 10,
      sizeBytes: 10,
      truncated: false,
    };
  }
}

const base = new FakeSkillPort([
  metadata("lei-plan"),
  metadata("lei-verify"),
  metadata("superpowers:writing-plans"),
  metadata("dynamic-workflows"),
]);

describe("persona-scoped skill port", () => {
  it("shows only lei-* skills to the Leiyi role", async () => {
    const port = createPersonaScopedSkillPort(base, "leiyi");
    const outcome = await port.discoverSkills({ workingDirectory: "/workspace" });
    expect(outcome.skills.map((skill) => skill.name)).toEqual(["lei-plan", "lei-verify"]);
    expect(outcome.totalDiscovered).toBe(2);
  });

  it("keeps lei-* skills out of every other role", async () => {
    const port = createPersonaScopedSkillPort(base, "luna-ponytail");
    const outcome = await port.discoverSkills({ workingDirectory: "/workspace" });
    expect(outcome.skills.map((skill) => skill.name)).toEqual([
      "superpowers:writing-plans",
      "dynamic-workflows",
    ]);
    expect(outcome.totalDiscovered).toBe(2);
  });

  it("rejects loading a lei-* skill outside the Leiyi role", async () => {
    const port = createPersonaScopedSkillPort(base, undefined);
    await expect(
      port.loadSkill({ name: "lei-plan", workingDirectory: "/workspace" }),
    ).rejects.toThrow("Skill is only available in the Leiyi role");
  });

  it("leaves explicit non-lei loads available inside Leiyi (semi-strict)", async () => {
    const port = createPersonaScopedSkillPort(base, "leiyi");
    const loaded = await port.loadSkill({
      name: "superpowers:writing-plans",
      workingDirectory: "/workspace",
    });
    expect(loaded.metadata.name).toBe("superpowers:writing-plans");
  });
});