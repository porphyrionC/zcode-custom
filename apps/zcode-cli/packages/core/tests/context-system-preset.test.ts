import { describe, expect, it, vi } from "vitest";
import type { PersonaPromptSnapshot } from "../src/context/sections/persona.js";
import { createContextBuilder } from "../src/context/index.js";

vi.mock("../src/context/sections/persona.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/context/sections/persona.js")>();
  const preset: PersonaPromptSnapshot = {
    id: "luna-ponytail",
    name: "Luna Code Luna",
    kind: "system_preset",
    prompt: "Luna Code Luna preset body: act as the maintainer.",
  };
  const normal: PersonaPromptSnapshot = {
    id: "custom-persona",
    name: "Custom Persona",
    kind: "identity",
    prompt: "Speak like a pirate.",
  };
  return {
    ...actual,
    readPersonaPromptSnapshot: (personaId: string) => {
      if (personaId === "luna-ponytail") return preset;
      if (personaId === "custom-persona") return normal;
      return actual.readPersonaPromptSnapshot(personaId);
    },
    buildPersonaSection: (personaId: string | undefined) => {
      if (personaId !== "custom-persona") return actual.buildPersonaSection(personaId);
      const content = `【Custom Persona】\n${normal.prompt}`;
      return {
        name: "Persona",
        source: "persona" as const,
        injectionTarget: "system" as const,
        cacheHint: "stable" as const,
        chars: content.length,
        tokens: 10,
        content,
        preview: content.slice(0, 100),
      };
    },
  };
});

const envInfo = {
  cwd: "/workspace",
  platform: "linux" as const,
  shell: "bash",
  osVersion: "Linux 6.6.0",
  nodeVersion: "v24.14.0",
};

const userInstructions = {
  filePath: "/workspace/AGENTS.md",
  fileName: "AGENTS.md",
  content: "Workspace rules must survive the system preset.",
  bytesRead: 46,
  sizeBytes: 46,
  truncated: false,
};

const skills = {
  diagnostics: [],
  totalDiscovered: 1,
  skills: [
    {
      name: "demo-skill",
      description: "Use this for demos",
      path: "/workspace/.zcode/skills/demo/SKILL.md",
      directory: "/workspace/.zcode/skills/demo",
      rootPath: "/workspace/.zcode/skills",
      scope: "project" as const,
      source: "zcode" as const,
      safeToAutoLoad: true,
      frontmatterKeys: [],
      policy: { allowImplicitInvocation: true },
    },
  ],
};

describe("ContextBuilder system preset", () => {
  it("replaces identity/behavior/style while keeping safety, Harness, env, skills, AGENTS and memos", () => {
    const result = createContextBuilder({
      workingDirectory: "/workspace",
      envInfo,
      personaId: "luna-ponytail",
      sessionMemoEnabled: true,
      skills,
      guidanceToolNames: ["Read", "Skill"],
      userInstructions,
      memoryRoot: "/workspace/.zcode/memory",
      memoryIndexContent: "- stale project memory index should not appear",
      outputStyle: { name: "Terse", prompt: "CUSTOM OUTPUT STYLE SHOULD NOT APPEAR" },
      currentDate: "2026-11-17",
    }).build();

    const sources = result.sections.map((section) => section.source);
    expect(sources).toContain("system_preset_safety");
    expect(sources).toContain("system_preset");
    expect(sources).toContain("env_info");
    expect(sources).toContain("session_memo");
    expect(sources).toContain("request_user_context");
    expect(sources).not.toContain("cli_prefix");
    expect(sources).not.toContain("identity");
    expect(sources).not.toContain("persona");
    expect(sources).not.toContain("dynamic_behavior");
    expect(sources).not.toContain("session_guidance");
    expect(sources).not.toContain("output_style");
    expect(sources).not.toContain("context_management");
    expect(sources).not.toContain("memory");

    const stableBody = String(result.systemMessages[0]?.content ?? "");
    expect(stableBody).toContain("IMPORTANT: Assist with authorized security testing");
    expect(stableBody).toContain("# Harness");
    expect(stableBody).toContain("Luna Code Luna preset body");
    expect(stableBody).not.toContain("You are ZCode, an interactive coding agent");
    expect(stableBody).not.toContain("# Agent Identity");
    expect(stableBody).not.toContain("Communicating with the user");
    expect(stableBody).not.toContain("# Session-specific guidance");
    expect(stableBody).not.toContain("CUSTOM OUTPUT STYLE SHOULD NOT APPEAR");
    expect(stableBody).not.toContain("When the conversation grows long");
    expect(stableBody).toContain("# Session memo");

    const dynamicBody = String(result.systemMessages[1]?.content ?? "");
    expect(dynamicBody).toContain("# Environment");
    expect(dynamicBody).not.toContain("# Session-specific guidance");
    expect(dynamicBody).not.toContain("When the conversation grows long");

    const meta = result.metaUserAttachments
      .map((attachment) => attachment.content)
      .join("\n");
    expect(meta).toContain("Workspace rules must survive the system preset.");
    expect(meta).toContain("Contents of /workspace/AGENTS.md (workspace instructions):");
    expect(meta).not.toContain("stale project memory index");
    expect(meta).not.toContain("MEMORY.md");
    expect(meta).toContain("demo-skill");
  });

  it("keeps normal personas additive instead of replacing the default identity", () => {
    const result = createContextBuilder({
      workingDirectory: "/workspace",
      envInfo,
      personaId: "custom-persona",
      sessionMemoEnabled: true,
      guidanceToolNames: ["Read"],
    }).build();

    const sources = result.sections.map((section) => section.source);
    expect(sources).toContain("identity");
    expect(sources).toContain("persona");
    expect(sources).not.toContain("system_preset");
    expect(sources).not.toContain("system_preset_safety");
    expect(result.systemMessages[0]?.content).toBe("You are ZCode, an interactive coding agent");
    expect(String(result.systemMessages[1]?.content ?? "")).toContain("Speak like a pirate.");
  });

  it("refuses ambiguous prompt sources for a system preset", () => {
    expect(() =>
      createContextBuilder({
        workingDirectory: "/workspace",
        envInfo,
        personaId: "luna-ponytail",
        customSystemPrompt: "user supplied replacement",
      }).build(),
    ).toThrow(/system preset and customSystemPrompt are mutually exclusive/);

    expect(() =>
      createContextBuilder({
        workingDirectory: "/workspace",
        envInfo,
        personaId: "luna-ponytail",
        workflowActor: { name: "child" },
      }).build(),
    ).toThrow(/system preset and workflowActor are mutually exclusive/);
  });
});