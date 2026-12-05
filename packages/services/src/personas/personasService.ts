import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import type { PersonaListResult, PersonaMeta, PersonaUpsertInput } from "@zcode/shared";
import { isSystemPresetPersonaId, personaIdSchema, type PersonaKind } from "@zcode/shared";
import { BUILT_IN_PERSONAS, DEFAULT_PERSONA_ID, builtInPersonaToMeta } from "./builtInPersonas.js";
import type { IPersonasService } from "./personas.js";

/**
 * 角色服务实现：`~/.zcodium/personas/<id>.md`。
 *
 * - `<id>.md` = frontmatter（name/description/model）+ 正文（prompt）。
 * - 内置角色首启种入磁盘（用户可直接编辑文件微调）；删除内置角色为空操作，
 *   文件被手删时 list/get 自动回落内置定义（自愈），resolve 恒可用。
 * - makeId 用 slug + 随机后缀，绝不复用已删角色的 id。
 */

const PERSONAS_DIR = () => join(resolveUserHomeDir(), ".zcodium", "personas");

function resolveUserHomeDir(): string {
  const envHome = process.env.HOME?.trim() || process.env.USERPROFILE?.trim();
  return envHome && envHome.length > 0 ? envHome : homedir();
}

function isSafeId(id: string): boolean {
  return personaIdSchema.safeParse(id).success;
}

function personaFile(id: string): string {
  return join(PERSONAS_DIR(), `${id}.md`);
}

/** 读取 config/settings 的种子记录：按 id 记「已种过」，用户删掉不复活。 */
function seededFilePath(): string {
  return join(PERSONAS_DIR(), ".seeded.json");
}

interface SeededState {
  seeded: Record<string, boolean>;
  /** 内置角色最近一次种入/更新的提示词哈希基线（跟随新版判断「用户是否改过」）。 */
  seededPrompt: Record<string, string>;
}

async function readSeededState(): Promise<SeededState> {
  try {
    const raw = await readFile(seededFilePath(), "utf-8");
    const parsed = JSON.parse(raw) as Partial<SeededState> | undefined;
    return {
      seeded: parsed?.seeded && typeof parsed.seeded === "object" ? parsed.seeded : {},
      seededPrompt:
        parsed?.seededPrompt && typeof parsed.seededPrompt === "object" ? parsed.seededPrompt : {},
    };
  } catch {
    return { seeded: {}, seededPrompt: {} };
  }
}

async function writeSeededState(state: SeededState): Promise<void> {
  await mkdir(PERSONAS_DIR(), { recursive: true });
  await writeFile(seededFilePath(), JSON.stringify(state, null, 2), "utf-8");
}

// ── 内置角色提示词跟随新版 ────────────────────────────────────────────────────

function promptHash(prompt: string): string {
  return createHash("sha256").update(prompt.replace(/\r\n/g, "\n").trim()).digest("hex");
}

/**
 * 让已种入的内置角色跟随新版默认提示词（移植自 Deva 的 seededPrompt 机制）：
 * 「用户没改过」= 磁盘上的提示词等于最近一次种入/更新时记录的基线哈希。
 * 只替换正文，frontmatter 原样保留；角色文件被手删或提示词被用户改过 → 不动。
 * .seeded.json 结构：{ seeded: Record<id, true>, seededPrompt: Record<id, hash> }。
 */
async function refreshBuiltInPromptBaselines(): Promise<void> {
  const state = await readSeededState();
  let changed = false;
  for (const def of BUILT_IN_PERSONAS) {
    const target = promptHash(def.prompt);
    if (state.seededPrompt[def.id] === target) continue;
    try {
      const raw = await readFile(personaFile(def.id), "utf-8");
      const parsed = parsePersonaMd(def.id, raw);
      const currentHash = promptHash(parsed.prompt);
      if (currentHash === target) {
        state.seededPrompt[def.id] = target;
        changed = true;
        continue;
      }
      // 无基线（旧版本种入）视为可能被用户改过：不动，等下次种子版本再比对。
      const baseline = state.seededPrompt[def.id];
      if (baseline !== undefined && baseline !== currentHash) continue;
      if (baseline === undefined) {
        // 首次补记基线：不重写文件，只把当前磁盘内容记为基线（保守，防误覆盖用户改动）。
        state.seededPrompt[def.id] = currentHash;
        changed = true;
        continue;
      }
      await writeFile(
        personaFile(def.id),
        composePersonaMd({
          name: parsed.name,
          description: parsed.description,
          opening: parsed.opening,
          avatar: parsed.avatar,
          model: parsed.model,
          prompt: def.prompt,
          kind: def.kind ?? parsed.kind,
        }),
        "utf-8",
      );
      state.seededPrompt[def.id] = target;
      changed = true;
    } catch {
      /* 文件读失败 → 跳过该角色，下次启动再试 */
    }
  }
  if (changed) await writeSeededState(state);
}

// ── Markdown 序列化 ──────────────────────────────────────────────────────────

function scalar(value: string): string {
  return JSON.stringify(value);
}

function composePersonaMd(input: {
  name: string;
  description: string;
  opening?: string;
  avatar?: string;
  model: string;
  prompt: string;
  kind?: PersonaKind;
}): string {
  const lines = ["---", `name: ${scalar(input.name)}`];
  if (input.description) lines.push(`description: ${scalar(input.description)}`);
  if (input.opening) lines.push(`opening: ${scalar(input.opening)}`);
  if (input.avatar) lines.push(`avatar: ${scalar(input.avatar)}`);
  if (input.model) lines.push(`model: ${scalar(input.model)}`);
  if (input.kind && input.kind !== "identity") lines.push(`kind: ${scalar(input.kind)}`);
  lines.push("---", "", input.prompt.trim(), "");
  return lines.join("\n");
}

function parsePersonaMd(id: string, raw: string): Omit<PersonaMeta, "builtIn"> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  const fields: Record<string, string> = {};
  if (match) {
    const frontmatter = match[1] ?? "";
    const body = match[2] ?? "";
    for (const line of frontmatter.split(/\r?\n/)) {
      const kv = /^(\w+):\s*(.*)$/.exec(line);
      if (!kv) continue;
      const key = kv[1] ?? "";
      const value = kv[2] ?? "";
      if (!key) continue;
      try {
        const parsed = JSON.parse(value) as unknown;
        if (typeof parsed === "string") fields[key] = parsed;
      } catch {
        fields[key] = value;
      }
    }
    const kind: PersonaKind = isSystemPresetPersonaId(id)
      ? "system_preset"
      : fields.kind === "system_preset"
        ? "system_preset"
        : "identity";
    return {
      id,
      name: fields.name || id,
      description: fields.description ?? "",
      opening: fields.opening ?? "",
      avatar: fields.avatar ?? "",
      model: fields.model ?? "",
      prompt: body.trim(),
      kind,
    };
  }
  return {
    id,
    name: id,
    description: "",
    opening: "",
    avatar: "",
    model: "",
    prompt: raw.trim(),
    kind: isSystemPresetPersonaId(id) ? "system_preset" : "identity",
  };
}

// ── id 生成 ──────────────────────────────────────────────────────────────────

/** slug + 随机后缀，撞盘重试——绝不复用已删角色的 id（防旧引用串身份）。 */
async function makeId(name: string): Promise<string> {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "persona";
  let id: string;
  do {
    id = `${slug}-${randomBytes(4).toString("hex")}`;
  } while (existsSync(personaFile(id)));
  return id;
}

// ── 服务实现 ─────────────────────────────────────────────────────────────────

async function listPersonaFiles(): Promise<string[]> {
  const dir = PERSONAS_DIR();
  if (!existsSync(dir)) return [];
  try {
    const entries = await readdir(dir);
    return entries.filter((e) => e.toLowerCase().endsWith(".md")).map((e) => e.slice(0, -3));
  } catch {
    return [];
  }
}

export function createPersonasService(): IPersonasService {
  return {
    async list(): Promise<PersonaListResult> {
      const ids = await listPersonaFiles();
      const out: PersonaMeta[] = [];
      for (const id of ids) {
        if (!isSafeId(id)) continue;
        try {
          const raw = await readFile(personaFile(id), "utf-8");
          const parsed = parsePersonaMd(id, raw);
          const builtIn = BUILT_IN_PERSONAS.some((p) => p.id === id);
          out.push({ ...parsed, builtIn });
        } catch {
          /* 读失败 → 跳过该文件 */
        }
      }
      // 内置角色文件被手删时自动回落内置定义（自愈，resolve 恒可用）。
      for (const p of BUILT_IN_PERSONAS) {
        if (!out.some((x) => x.id === p.id)) out.push(builtInPersonaToMeta(p));
      }
      out.sort((a, b) => {
        if (a.builtIn !== b.builtIn) return a.builtIn ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return { personas: out, defaultPersonaId: DEFAULT_PERSONA_ID };
    },

    async get(params: { id: string }): Promise<{ persona: PersonaMeta | null }> {
      const { id } = params;
      if (!isSafeId(id)) return { persona: null };
      try {
        const raw = await readFile(personaFile(id), "utf-8");
        const parsed = parsePersonaMd(id, raw);
        return {
          persona: { ...parsed, builtIn: BUILT_IN_PERSONAS.some((p) => p.id === id) },
        };
      } catch {
        const builtIn = BUILT_IN_PERSONAS.find((p) => p.id === id);
        return { persona: builtIn ? builtInPersonaToMeta(builtIn) : null };
      }
    },

    async upsert(params: { input: PersonaUpsertInput }): Promise<{ persona: PersonaMeta }> {
      const input = params.input;
      const name = input.name.trim() || "未命名角色";
      let id = input.id && isSafeId(input.id) ? input.id : "";
      if (!id) id = await makeId(name);
      const builtInDef = BUILT_IN_PERSONAS.find((p) => p.id === id);
      let existingKind: PersonaKind | undefined;
      if (!builtInDef) {
        try {
          existingKind = parsePersonaMd(id, await readFile(personaFile(id), "utf-8")).kind;
        } catch {
          existingKind = undefined;
        }
      }
      const kind: PersonaKind = builtInDef?.kind ?? existingKind ?? "identity";
      const md = composePersonaMd({
        name,
        description: (input.description ?? "").trim(),
        opening: (input.opening ?? "").trim(),
        avatar: (input.avatar ?? "").trim(),
        model: (input.model ?? "").trim(),
        prompt: input.prompt ?? "",
        kind,
      });
      await mkdir(PERSONAS_DIR(), { recursive: true });
      await writeFile(personaFile(id), md, "utf-8");
      const builtIn = BUILT_IN_PERSONAS.some((p) => p.id === id);
      return {
        persona: {
          id,
          name,
          description: (input.description ?? "").trim(),
          opening: (input.opening ?? "").trim(),
          avatar: (input.avatar ?? "").trim(),
          model: (input.model ?? "").trim(),
          prompt: input.prompt ?? "",
          builtIn,
          kind,
        },
      };
    },

    async delete(params: { id: string }): Promise<void> {
      const { id } = params;
      if (!isSafeId(id)) return;
      if (BUILT_IN_PERSONAS.some((p) => p.id === id)) return;
      try {
        await rm(personaFile(id), { force: true });
      } catch {
        /* 忽略删除失败 */
      }
    },

    async resolve(params: { personaId?: string }): Promise<{ personaId: string }> {
      const want = params.personaId;
      if (want && isSafeId(want)) {
        const { persona } = await this.get({ id: want });
        if (persona) return { personaId: persona.id };
      }
      return { personaId: DEFAULT_PERSONA_ID };
    },
  };
}

/**
 * 已下线的内置角色清理。
 * 只删除仍是产品内置版（显示名为「小码酱」）的种子文件；用户主动改过名字的保留为自定义角色。
 */
async function removeRetiredBuiltInPersonas(): Promise<void> {
  const retired: ReadonlyArray<{ id: string; builtInName: string }> = [
    { id: "xiaomajiang", builtInName: "小码酱" },
  ];
  const state = await readSeededState();
  let changed = false;
  for (const item of retired) {
    try {
      const raw = await readFile(personaFile(item.id), "utf-8");
      const parsed = parsePersonaMd(item.id, raw);
      if (parsed.name !== item.builtInName) continue;
      await rm(personaFile(item.id), { force: true });
      changed = true;
    } catch {
      /* 文件不存在 → 无需清理 */
    }
    if (state.seeded[item.id]) {
      delete state.seeded[item.id];
      delete state.seededPrompt[item.id];
      changed = true;
    }
  }
  if (changed) await writeSeededState(state);
}

/** 首启种子：幂等 + 防复活（按 .seeded.json 记录；用户删过的不重种）+ 内置提示词跟随新版。 */
export async function ensureSeededPersonas(): Promise<void> {
  await removeRetiredBuiltInPersonas();
  const state = await readSeededState();
  let changed = false;
  for (const def of BUILT_IN_PERSONAS) {
    if (state.seeded[def.id] === true) continue;
    await mkdir(PERSONAS_DIR(), { recursive: true });
    try {
      // 升级前已存在的同名文件可能是用户手写的角色：不覆盖，只记录「已种过」。
      // 基线写成内置提示词哈希而不是文件哈希，后续版本刷新才会把它当成用户改动跳过。
      await readFile(personaFile(def.id), "utf-8");
      state.seeded[def.id] = true;
      state.seededPrompt[def.id] = promptHash(def.prompt);
      changed = true;
      continue;
    } catch {
      /* 文件不存在 → 正常种入 */
    }
    await writeFile(
      personaFile(def.id),
      composePersonaMd({
        name: def.name,
        description: def.description,
        opening: def.opening ?? "",
        avatar: def.avatar ?? "",
        model: "",
        prompt: def.prompt,
        kind: def.kind,
      }),
      "utf-8",
    );
    state.seeded[def.id] = true;
    state.seededPrompt[def.id] = promptHash(def.prompt);
    changed = true;
  }
  if (changed) await writeSeededState(state);
  // 已种入但基线缺失/提示词有新版：跟随（用户改过的不动）。
  await refreshBuiltInPromptBaselines();
  // 内置角色的显示名随产品改名（如 Luna Code Luna → 戴安娜）：仅当用户没有改过名字时跟随。
  await migrateBuiltInNames();
  // 内置角色头像回填：旧版本种入的文件没有 avatar 字段，写入新版默认 spec
  // （只补空值——用户/编辑器之后的改动不覆盖）。
  await backfillBuiltInAvatars();
  // 开场白字段是后加的：旧版本种入的内置文件没有该字段，仅补空值。
  await backfillBuiltInOpenings();
}

/** 内置角色改名迁移：当前文件里的 name 仍是旧内置名时才改，用户自定义名不动。 */
async function migrateBuiltInNames(): Promise<void> {
  for (const def of BUILT_IN_PERSONAS) {
    if (!def.previousNames?.length) continue;
    try {
      const raw = await readFile(personaFile(def.id), "utf-8");
      const parsed = parsePersonaMd(def.id, raw);
      if (!def.previousNames.includes(parsed.name)) continue;
      await writeFile(
        personaFile(def.id),
        composePersonaMd({
          name: def.name,
          description: parsed.description,
          opening: parsed.opening,
          avatar: parsed.avatar,
          model: parsed.model,
          prompt: parsed.prompt,
          kind: parsed.kind,
        }),
        "utf-8",
      );
    } catch {
      /* 文件不存在或读写失败 → 跳过 */
    }
  }
}

/** 给 avatar 为空的内置角色文件补上默认头像 spec；其余字段原样保留。 */
async function backfillBuiltInAvatars(): Promise<void> {
  for (const def of BUILT_IN_PERSONAS) {
    if (!def.avatar) continue;
    try {
      const raw = await readFile(personaFile(def.id), "utf-8");
      const parsed = parsePersonaMd(def.id, raw);
      if (parsed.avatar) continue;
      await writeFile(
        personaFile(def.id),
        composePersonaMd({
          name: parsed.name,
          description: parsed.description,
          opening: parsed.opening,
          avatar: def.avatar,
          model: parsed.model,
          prompt: parsed.prompt,
          kind: parsed.kind,
        }),
        "utf-8",
      );
    } catch {
      /* 文件不存在（用户删了内置角色）或读写失败 → 跳过 */
    }
  }
}

/** 给 opening 为空的内置角色文件补上默认开场白；其余字段原样保留。 */
async function backfillBuiltInOpenings(): Promise<void> {
  for (const def of BUILT_IN_PERSONAS) {
    if (!def.opening) continue;
    try {
      const raw = await readFile(personaFile(def.id), "utf-8");
      const parsed = parsePersonaMd(def.id, raw);
      if (parsed.opening) continue;
      // 用户手写/改写的文件不属于内置种子，不能因为补字段而被改写；
      // 仅改名（如「柠檬: OpenHands 工程」）或提示词仍是内置原文的角色仍可安全补开场白。
      const keepsBuiltInName = parsed.name === def.name || parsed.name.includes(def.name);
      if (!keepsBuiltInName && promptHash(parsed.prompt) !== promptHash(def.prompt)) continue;
      await writeFile(
        personaFile(def.id),
        composePersonaMd({
          name: parsed.name,
          description: parsed.description,
          opening: def.opening,
          avatar: parsed.avatar,
          model: parsed.model,
          prompt: parsed.prompt,
          kind: parsed.kind,
        }),
        "utf-8",
      );
    } catch {
      /* 文件不存在（用户删了内置角色）或读写失败 → 跳过 */
    }
  }
}
