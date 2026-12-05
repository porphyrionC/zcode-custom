/**
 * Persona-scoped skill visibility.
 *
 * 雷伊（leiyi）带一套随 CLI 内置的 `lei-*` 技能包。它不是用户插件：不进入
 * 设置页/插件市场，也不应该出现在其他角色的技能目录里。
 *
 * 策略（半严格）：
 * - 雷伊：模型可见目录只保留 `lei-*`；其他技能名仍可由用户显式命令触发，
 *   因此不在 loadSkill 处一刀切拒绝。
 * - 其他角色：目录里剔除 `lei-*`，并且拒绝按名加载，保证技能包不会泄漏到
 *   默认预设或其他角色。
 *
 * 这个端口只包在会话自己的 skillPort 上，不改变全局技能发现/设置页数据。
 */
import type {
  SkillContent,
  SkillLoadOutcome,
  SkillOperationOptions,
  SkillPort,
} from "@zcode/contracts";
import { isLeiyiSkillName, LEIYI_PERSONA_ID } from "@zcode/shared";

class PersonaScopedSkillPort implements SkillPort {
  private readonly isLeiyi: boolean;

  constructor(
    private readonly parent: SkillPort,
    personaId: string | undefined,
  ) {
    this.isLeiyi = personaId === LEIYI_PERSONA_ID;
  }

  async discoverSkills(
    request: Parameters<SkillPort["discoverSkills"]>[0],
    options?: SkillOperationOptions,
  ): Promise<SkillLoadOutcome> {
    const outcome = await this.parent.discoverSkills(request, options);
    const skills = outcome.skills.filter((skill) =>
      this.isLeiyi ? isLeiyiSkillName(skill.name) : !isLeiyiSkillName(skill.name),
    );
    return {
      ...outcome,
      skills,
      totalDiscovered: skills.length,
    };
  }

  async loadSkill(
    request: Parameters<SkillPort["loadSkill"]>[0],
    options?: SkillOperationOptions,
  ): Promise<SkillContent> {
    if (!this.isLeiyi && isLeiyiSkillName(request.name)) {
      throw new Error("Skill is only available in the Leiyi role");
    }
    return this.parent.loadSkill(request, options);
  }
}

export function createPersonaScopedSkillPort(
  parent: SkillPort,
  personaId: string | undefined,
): SkillPort {
  return new PersonaScopedSkillPort(parent, personaId);
}