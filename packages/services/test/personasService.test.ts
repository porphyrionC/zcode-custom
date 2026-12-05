import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LEIYI_SKILL_NAMES } from "@zcode/shared";
import { LEIYI_PROMPT } from "../src/personas/leiyiPrompt.js";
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

/** 固定环境后调用，避免测试内重复写路径。 */
function ensureSeededPersonasForTest(): Promise<void> {
  return ensureSeededPersonas();
}

describe("personas service system preset", () => {
  it("seeds 戴安娜 as a system preset that exposes the kind to the UI", async () => {
    await ensureSeededPersonas();

    const raw = readFileSync(personaPath("luna-ponytail"), "utf-8");
    expect(raw).toContain('kind: "system_preset"');
    expect(raw).toContain("# 戴安娜");

    const service = createPersonasService();
    const { persona } = await service.get({ id: "luna-ponytail" });
    expect(persona).toMatchObject({
      id: "luna-ponytail",
      name: "戴安娜",
      kind: "system_preset",
      builtIn: true,
    });
  });

  it("renames the legacy Luna Code Luna built-in to 戴安娜 and keeps the prompt", async () => {
    await ensureSeededPersonas();
    const legacy = readFileSync(personaPath("luna-ponytail"), "utf-8").replace(
      'name: "戴安娜"',
      'name: "Luna Code Luna"',
    );
    writeFileSync(personaPath("luna-ponytail"), legacy, "utf-8");

    await ensureSeededPersonas();

    const migrated = readFileSync(personaPath("luna-ponytail"), "utf-8");
    expect(migrated).toContain('name: "戴安娜"');
    expect(migrated).toContain("# 戴安娜");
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

  it("seeds 雷伊 as a system preset with the Lei skill contract", async () => {
    await ensureSeededPersonas();

    const raw = readFileSync(personaPath("leiyi"), "utf-8");
    expect(raw).toContain('kind: "system_preset"');
    expect(raw).toContain("# Luna Code Leiyi");
    expect(raw).toContain("Lei skill contract");
    expect(raw).toContain("`lei-verify`");

    const service = createPersonasService();
    const { persona } = await service.get({ id: "leiyi" });
    expect(persona).toMatchObject({
      id: "leiyi",
      name: "雷伊",
      kind: "system_preset",
      builtIn: true,
    });
  });

  it("keeps the Lei prompt contract in sync with the bundled skill names", () => {
    for (const name of LEIYI_SKILL_NAMES) {
      expect(LEIYI_PROMPT).toContain(`\`${name}\``);
    }
    expect(LEIYI_PROMPT).toContain("Lei skill contract");
    expect(LEIYI_PROMPT).toContain("After compaction");
    expect(LEIYI_PROMPT).toContain("Reply to the user in Chinese");
    expect(LEIYI_PROMPT).toContain("code comments");
  });

  it("preserves the system preset kind when the user edits the prompt", async () => {
    await ensureSeededPersonas();
    const service = createPersonasService();

    await service.upsert({
      input: {
        id: "luna-ponytail",
        name: "戴安娜",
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

  it("seeds opening statements for built-in roles", async () => {
    await ensureSeededPersonasForTest();
    const service = createPersonasService();
    const { persona } = await service.get({ id: "luna-ponytail" });
    expect(persona?.opening).toContain("我是戴安娜");
    expect(readFileSync(personaPath("luna-ponytail"), "utf-8")).toContain("opening:");
  });

  it("removes the retired xiaomajiang built-in seed", async () => {
    mkdirSync(join(home, ".zcodium", "personas"), { recursive: true });
    writeFileSync(
      personaPath("xiaomajiang"),
      ["---", 'name: "小码酱"', "---", "", "内置提示词", ""].join("\n"),
      "utf-8",
    );

    await ensureSeededPersonasForTest();

    expect(existsSync(personaPath("xiaomajiang"))).toBe(false);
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
