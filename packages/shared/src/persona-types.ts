import { z } from "zod";

/**
 * 角色（Persona）：会话可绑定的附加身份提示词。
 *
 * 设计（移植自 Deva 的 personas 层）：
 * - 身份 = 文件名 id（恒定），显示名 = frontmatter name（可改）。
 * - 会话创建时一次性绑定 personaId，之后不改写；绑定失效时读取方回落默认角色。
 * - 角色只注入身份/语气/风格，不收窄任何工具；注入时恒带安全边界前言，
 *   不得凌驾系统规范与安全底线。
 */

export const personaIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/)
  .refine((v) => v !== "." && v !== "..");

export const PERSONA_KINDS = ["identity", "system_preset"] as const;
export type PersonaKind = (typeof PERSONA_KINDS)[number];
export const personaKindSchema = z.enum(PERSONA_KINDS);

/**
 * Built-in personas whose prompt is a complete agent preset, not an additive
 * identity layer. These bypass the default identity/behavior stack and may
 * bring role-scoped tools (DocInit) and project-memory policy.
 */
export const LUNA_PONYTAIL_PERSONA_ID = "luna-ponytail";
/** OpenHands 工程手册移植版：完整系统预设，强调验证闭环、排查、Git/PR 与供应链安全。 */
export const OPENHANDS_ENGINEER_PERSONA_ID = "openhands-engineer";
/**
 * 雷伊：面向 DeepSeek Flash / Qwen Flash 等较小模型的写代码工程模式。
 * 它带一套角色专属的 lei-* 技能包；技能只在该角色下可见。
 */
export const LEIYI_PERSONA_ID = "leiyi";
/** 雷伊技能名前缀；技能包随 CLI 内置，但不是用户可管理的插件。 */
export const LEIYI_SKILL_PREFIX = "lei-";
/** 雷伊首批技能名；prompt、打包必需资产与测试共用这一份清单。 */
export const LEIYI_SKILL_NAMES = [
  "lei-plan",
  "lei-verify",
  "lei-unstick",
  "lei-tdd",
  "lei-blueprint",
  "lei-blast-radius",
  "lei-sharpen",
  "lei-principles",
] as const;
export const SYSTEM_PERSONA_IDS = [
  LUNA_PONYTAIL_PERSONA_ID,
  OPENHANDS_ENGINEER_PERSONA_ID,
  LEIYI_PERSONA_ID,
] as const;

/**
 * 内置但不在角色页/选择器展示的角色。
 * `zcodium` 是历史默认 persona（品牌名为 Luna Code）：保留定义用于默认回落和
 * 老会话绑定兼容，但不再作为可选角色显示。
 */
export const HIDDEN_BUILT_IN_PERSONA_IDS = ["zcodium"] as const;

export function isHiddenPersonaId(id: string | undefined): boolean {
  return id !== undefined && (HIDDEN_BUILT_IN_PERSONA_IDS as readonly string[]).includes(id);
}

export function isSystemPresetPersonaId(id: string | undefined): boolean {
  return id !== undefined && (SYSTEM_PERSONA_IDS as readonly string[]).includes(id);
}

/** 是否为雷伊专属技能名。用于 persona 级技能可见性与加载限制。 */
export function isLeiyiSkillName(name: string | undefined): boolean {
  return typeof name === "string" && name.startsWith(LEIYI_SKILL_PREFIX);
}

export const personaMetaSchema = z.object({
  /** 文件名（去 .md），稳定身份。 */
  id: personaIdSchema,
  /** 显示名（frontmatter name），可改。 */
  name: z.string().min(1),
  /** 专长，一句话。 */
  description: z.string(),
  /** 会话开场白：选定该角色后展示在输入框上方；空 = 不展示。 */
  opening: z.string().optional(),
  /** 头像 spec（JSON 字符串：selections/colors/background）；空串 = 由 id 确定性生成。 */
  avatar: z.string(),
  /** 偏好模型引用 "providerId:modelId"；空串 = 跟随会话默认。 */
  model: z.string(),
  /** 正文 = 附加进系统提示词的身份/语气/风格；system_preset 时是完整预设正文。 */
  prompt: z.string(),
  /** 内置角色（种子）：界面不允许删除，提示词可跟随新版。 */
  builtIn: z.boolean(),
  /**
   * identity = 普通附加身份；system_preset = 完整系统预设（替换默认身份/行为，
   * 可带角色专属工具与记忆策略）。旧数据缺省按 identity 处理。
   */
  kind: personaKindSchema.optional(),
});
export type PersonaMeta = z.infer<typeof personaMetaSchema>;

export interface PersonaUpsertInput {
  /** 有 id → 覆盖该文件；无 id → 新建（据 name 生成稳定文件名 id）。 */
  id?: string;
  name: string;
  description?: string;
  /** 会话开场白；省略 = 留空。 */
  opening?: string;
  /** 头像 spec（JSON 字符串）；省略 = 新建留空（由 id 生成）。 */
  avatar?: string;
  model?: string;
  prompt?: string;
}

export interface PersonaListResult {
  personas: PersonaMeta[];
  /** 默认角色 id（绑定缺失/失效时的回落目标）。 */
  defaultPersonaId: string;
}

export interface PersonaDeleteParams {
  id: string;
}
