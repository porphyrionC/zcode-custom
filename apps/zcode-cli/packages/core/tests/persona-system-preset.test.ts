import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildPersonaSection,
  buildSystemPresetSection,
  readPersonaPromptSnapshot,
} from "../src/context/sections/persona.js";
import { createContextBuilder } from "../src/context/index.js";

let home: string;
let previousHome: string | undefined;
let previousUserProfile: string | undefined;

beforeEach(() => {
  previousHome = process.env.HOME;
  previousUserProfile = process.env.USERPROFILE;
  home = mkdtempSync(join(tmpdir(), "zcodium-persona-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  mkdirSync(join(home, ".zcodium", "personas"), { recursive: true });
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  if (previousUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = previousUserProfile;
  rmSync(home, { recursive: true, force: true });
});

function writePersona(id: string, frontmatter: string[], prompt: string): void {
  writeFileSync(
    join(home, ".zcodium", "personas", `${id}.md`),
    ["---", ...frontmatter, "---", "", prompt, ""].join("\n"),
    "utf-8",
  );
}

describe("persona prompt snapshot", () => {
  it("forces the known system preset id even without a kind frontmatter field", () => {
    writePersona("luna-ponytail", ['name: "Luna Code Luna"'], "# Luna body");
    expect(readPersonaPromptSnapshot("luna-ponytail")).toEqual({
      id: "luna-ponytail",
      name: "Luna Code Luna",
      kind: "system_preset",
      prompt: "# Luna body",
    });
  });

  it("keeps a known system preset when the file claims to be a normal identity", () => {
    writePersona("luna-ponytail", ['name: "Luna"', 'kind: "identity"'], "# Luna body");
    expect(readPersonaPromptSnapshot("luna-ponytail")?.kind).toBe("system_preset");
  });

  it("treats other personas as additive identity prompts", () => {
    writePersona("reviewer", ['name: "Reviewer"'], "Review code carefully.");
    const snapshot = readPersonaPromptSnapshot("reviewer");
    expect(snapshot).toMatchObject({
      id: "reviewer",
      name: "Reviewer",
      kind: "identity",
      prompt: "Review code carefully.",
    });

    const section = buildPersonaSection("reviewer");
    expect(section?.source).toBe("persona");
    expect(section?.content).toContain("角色设定");
    expect(section?.content).toContain("Review code carefully.");
  });

  it("routes the system preset through the replacement section, not the additive persona section", () => {
    writePersona("luna-ponytail", ['name: "Luna"'], "# Luna body");
    const snapshot = readPersonaPromptSnapshot("luna-ponytail")!;
    expect(buildPersonaSection("luna-ponytail")).toBeNull();
    expect(buildSystemPresetSection(snapshot)).toMatchObject({
      source: "system_preset",
      content: "# Luna body",
    });
  });

  it("returns null when the persona file is missing or blank", () => {
    expect(readPersonaPromptSnapshot("missing")).toBeNull();
    writePersona("blank", ['name: "Blank"'], "");
    expect(readPersonaPromptSnapshot("blank")).toBeNull();
  });

  it("builds the full system preset branch from the on-disk Luna file", () => {
    writePersona(
      "luna-ponytail",
      ['name: "Luna Code Luna"', 'kind: "system_preset"'],
      "# Luna body\n\nKeep the workspace safe.",
    );

    const result = createContextBuilder({
      workingDirectory: "/workspace",
      envInfo: {
        cwd: "/workspace",
        platform: "linux",
        shell: "bash",
        osVersion: "Linux 6.6.0",
        nodeVersion: "v24.14.0",
      },
      personaId: "luna-ponytail",
      sessionMemoEnabled: true,
    }).build();

    const sources = result.sections.map((section) => section.source);
    expect(sources).toContain("system_preset_safety");
    expect(sources).toContain("system_preset");
    expect(sources).toContain("session_memo");
    expect(sources).not.toContain("cli_prefix");
    expect(sources).not.toContain("identity");

    const stableBody = String(result.systemMessages[0]?.content ?? "");
    expect(stableBody).toContain("IMPORTANT: Assist with authorized security testing");
    expect(stableBody).toContain("# Luna body");
    expect(stableBody).toContain("Keep the workspace safe.");
    expect(stableBody).not.toContain("You are ZCode, an interactive coding agent");
  });
});