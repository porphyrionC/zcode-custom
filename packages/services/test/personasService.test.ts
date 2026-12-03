import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPersonasService, ensureSeededPersonas } from "../src/personas/personasService.js";

let home: string;
let previousHome: string | undefined;
let previousUserProfile: string | undefined;

beforeEach(() => {
  previousHome = process.env.HOME;
  previousUserProfile = process.env.USERPROFILE;
  home = mkdtempSync(join(tmpdir(), "zcodium-personas-service-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  if (previousUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = previousUserProfile;
  rmSync(home, { recursive: true, force: true });
});

function personaPath(id: string): string {
  return join(home, ".zcodium", "personas", `${id}.md`);
}

describe("personas service system preset", () => {
  it("seeds Luna Code Luna as a system preset that exposes the kind to the UI", async () => {
    await ensureSeededPersonas();

    const raw = readFileSync(personaPath("luna-ponytail"), "utf-8");
    expect(raw).toContain('kind: "system_preset"');
    expect(raw).toContain("# Luna Code Luna");

    const service = createPersonasService();
    const { persona } = await service.get({ id: "luna-ponytail" });
    expect(persona).toMatchObject({
      id: "luna-ponytail",
      name: "Luna Code Luna",
      kind: "system_preset",
      builtIn: true,
    });
  });

  it("seeds OpenHands Engineer as a system preset", async () => {
    await ensureSeededPersonas();

    const raw = readFileSync(personaPath("openhands-engineer"), "utf-8");
    expect(raw).toContain('kind: "system_preset"');
    expect(raw).toContain("# Luna Code OpenHands Engineer");

    const service = createPersonasService();
    const { persona } = await service.get({ id: "openhands-engineer" });
    expect(persona).toMatchObject({
      id: "openhands-engineer",
      name: "OpenHands 工程",
      kind: "system_preset",
      builtIn: true,
    });
  });

  it("preserves the system preset kind when the user edits the prompt", async () => {
    await ensureSeededPersonas();
    const service = createPersonasService();

    await service.upsert({
      input: {
        id: "luna-ponytail",
        name: "Luna Code Luna",
        description: "edited",
        model: "",
        prompt: "# edited prompt\nKeep the fixed safety section.",
      },
    });

    const raw = readFileSync(personaPath("luna-ponytail"), "utf-8");
    expect(raw).toContain('kind: "system_preset"');
    expect(raw).toContain("# edited prompt");

    // Restart-time seeding must not overwrite the user's edited prompt.
    await ensureSeededPersonas();
    const { persona } = await service.get({ id: "luna-ponytail" });
    expect(persona?.kind).toBe("system_preset");
    expect(persona?.prompt).toContain("# edited prompt");
  });

  it("does not overwrite a pre-existing user persona on first seed", async () => {
    mkdirSync(join(home, ".zcodium", "personas"), { recursive: true });
    const userContent = ["---", 'name: "My Luna"', "---", "", "hand-written prompt", ""].join("\n");
    writeFileSync(personaPath("luna-ponytail"), userContent, "utf-8");

    await ensureSeededPersonas();

    expect(readFileSync(personaPath("luna-ponytail"), "utf-8")).toBe(userContent);
    const service = createPersonasService();
    const { persona } = await service.get({ id: "luna-ponytail" });
    expect(persona?.prompt).toBe("hand-written prompt");
    // 已知系统预设 id 即使文件里没有 kind，也不能退化成普通角色。
    expect(persona?.kind).toBe("system_preset");
  });
});
