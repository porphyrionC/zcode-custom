// ============================================================
// Persona Section Builder（角色绑定：会话级身份提示词）
// ============================================================

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PersonaKind } from "@zcode/shared";
import { isSystemPresetPersonaId } from "@zcode/shared";
import type { ContextSection } from "../types.js";
import { estimateTokens } from "../utils.js";
import { buildHarnessBlock, buildSecurityNotice } from "./identity.js";

/**
 * 角色提示词目录：与 services 层 personasService 同一事实源（~/.zcodium/personas/<id>.md）。
 * CLI 侧直读磁盘：角色文件由用户/服务维护，runtime 每会话初始化读一次，会话内不再变
 * （stable 缓存）。绑定失效（文件不存在）→ 返回 null，不注入该 section。
 */
function personasDir(): string {
  const envHome = process.env.HOME?.trim() || process.env.USERPROFILE?.trim();
  return join(envHome && envHome.length > 0 ? envHome : homedir(), ".zcodium", "personas");
}

function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id) && id !== "." && id !== "..";
}

export interface PersonaPromptSnapshot {
  id: string;
  name: string;
  kind: PersonaKind;
  prompt: string;
}

/** 解析 frontmatter（name/kind）+ 正文。 */
function parsePersonaMd(id: string, raw: string): PersonaPromptSnapshot {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) {
    return {
      id,
      name: "",
      kind: isSystemPresetPersonaId(id) ? "system_preset" : "identity",
      prompt: raw.trim(),
    };
  }

  const fields: Record<string, string> = {};
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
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

  return {
    id,
    name: fields.name ?? "",
    kind:
      isSystemPresetPersonaId(id) || fields.kind === "system_preset"
        ? "system_preset"
        : "identity",
    prompt: (match[2] ?? "").trim(),
  };
}

/**
 * 读取角色文件的 prompt snapshot。system preset 以稳定 id 为准：即使用户在
 * frontmatter 里删了 kind，也不能把完整系统预设降级成普通附加角色。
 */
export function readPersonaPromptSnapshot(personaId: string): PersonaPromptSnapshot | null {
  if (!isSafeId(personaId)) return null;
  const file = join(personasDir(), `${personaId}.md`);
  if (!existsSync(file)) return null;
  try {
    const raw = readFileSync(file, "utf-8");
    const snapshot = parsePersonaMd(personaId, raw);
    return snapshot.prompt ? snapshot : null;
  } catch {
    return null;
  }
}

function buildPersonaContent(snapshot: PersonaPromptSnapshot): string | null {
  if (!snapshot.prompt) return null;
  // 安全边界前言（移植自 Deva 的角色注入层）：普通角色只提供身份/语气/风格，
  // 恒不得凌驾系统规范与安全底线。规范与安全行在 identity section，本段在它之后叠加。
  const header = [
    "───────── 角色设定（Persona） ─────────",
    "以下是本次会话的角色设定（身份、性格、语气、行文风格）。在不违反上述规范与安全底线的前提下，请在本次会话中始终以该角色的身份与风格回应：",
  ];
  const body = snapshot.name ? `【${snapshot.name}】\n${snapshot.prompt}` : snapshot.prompt;
  return [...header, body].join("\n");
}

/** 普通附加角色。system preset 不走这里，由 buildSystemPresetSection 处理。 */
export function buildPersonaSection(personaId: string | undefined): ContextSection | null {
  if (!personaId) return null;
  const snapshot = readPersonaPromptSnapshot(personaId);
  if (!snapshot || snapshot.kind === "system_preset") return null;
  const content = buildPersonaContent(snapshot);
  if (!content) return null;
  return {
    name: "Persona",
    source: "persona",
    injectionTarget: "system",
    // 会话内恒定：同一 personaId 同一文件快照，保证提示缓存前缀稳定。
    cacheHint: "stable",
    chars: content.length,
    tokens: estimateTokens(content),
    content,
    preview: content.slice(0, 100),
  };
}

/**
 * 完整系统预设的安全底线。它由 builder 固定拼接，不属于可编辑的角色正文；
 * 用户微调 prompt 时不能删除安全声明与 Harness 约束。
 */
export function buildSystemPresetSafetySection(): ContextSection {
  const content = [
    buildSecurityNotice(),
    "",
    buildHarnessBlock(),
    "",
    "These constraints are fixed and take precedence over the system preset prompt below.",
  ].join("\n");
  return {
    name: "System Preset Safety",
    source: "system_preset_safety",
    injectionTarget: "system",
    cacheHint: "stable",
    chars: content.length,
    tokens: estimateTokens(content),
    content,
    preview: content.slice(0, 100),
  };
}

/** 完整系统预设正文：替换默认 identity/behavior/style，由用户可编辑的角色文件提供。 */
export function buildSystemPresetSection(snapshot: PersonaPromptSnapshot): ContextSection {
  const content = snapshot.prompt;
  return {
    name: "System Preset",
    source: "system_preset",
    injectionTarget: "system",
    cacheHint: "stable",
    chars: content.length,
    tokens: estimateTokens(content),
    content,
    preview: content.slice(0, 100),
  };
}