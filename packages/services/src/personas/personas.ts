import type { PersonaListResult, PersonaMeta, PersonaUpsertInput } from "@zcode/shared";
import { ServiceChannels } from "@zcode/shared";
import { createServiceDescriptor } from "../descriptors.js";

/**
 * 角色（Persona）管理服务：会话可绑定的附加身份提示词。
 *
 * 存储与语义（移植自 Deva 的 personas 层）：
 * - 每个角色一个 Markdown 文件（frontmatter name/description/model + 正文 prompt）。
 * - 身份 = 文件名 id（恒定）；显示名可改，改名不搬迁文件。
 * - 新建角色生成 slug + 随机后缀 id，绝不复用已删角色的 id（防旧引用串身份）。
 * - 角色只注入身份/语气/风格，不收窄任何工具；内置角色不可删除。
 */
export interface IPersonasService {
  /** 列出全部角色（按内置在前、名称排序）；返回默认角色 id。 */
  list(): Promise<PersonaListResult>;

  /** 读取单个角色；不存在返回 null。 */
  get(params: { id: string }): Promise<{ persona: PersonaMeta | null }>;

  /** 新建或覆盖角色；新建时省略 id。返回最终记录。 */
  upsert(params: { input: PersonaUpsertInput }): Promise<{ persona: PersonaMeta }>;

  /** 删除角色；内置角色不可删（静默忽略）。绑定的会话由读取方回落默认角色。 */
  delete(params: { id: string }): Promise<void>;

  /** 解析会话绑定的角色 id：非法/不存在 → 默认角色 id。 */
  resolve(params: { personaId?: string }): Promise<{ personaId: string }>;
}

export const IPersonasService = createServiceDescriptor<IPersonasService>(
  ServiceChannels.Personas,
);
