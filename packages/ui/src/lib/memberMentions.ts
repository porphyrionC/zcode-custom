import type { PersonaMeta } from "@zcode/shared";
import type { IServiceAccessor } from "@zcode/services";

/**
 * 成员 @提及（UI 侧）：从消息文本里识别 `@名字`（名字来自「已启用角色」与「现有成员」），
 * 对尚未成为成员的角色先建成员（deva 的 mention 语义：@ 请来协助、不改变主角色工作方式），
 * 返回点名成功的成员名列表——随 sendText 的 mentionedMembers 下发，CLI 注入模型可见注记。
 *
 * 仅从已知名字里匹配（不解析任意 @ 串）：避免文件/命令 @ 与普通 @ 文字误判；
 * 长名优先（@设计师 不算命中 @设计）。
 */
export function extractMentionedNames(text: string, knownNames: readonly string[]): string[] {
  if (!text.includes("@")) return [];
  const ordered = [...knownNames]
    .map((n) => n.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const hit = new Set<string>();
  for (const name of ordered) {
    if (text.includes(`@${name}`)) hit.add(name);
  }
  return [...hit];
}

export async function resolveMemberMentions(params: {
  text: string;
  sessionId: string;
  workspacePath: string;
  workspaceIdentity?: string;
  services: Pick<IServiceAccessor, "zcodeSessionService">;
  personas: readonly PersonaMeta[];
  /** 现有成员名（来自 memberList；缺省由本函数查询）。 */
  existingMemberNames?: readonly string[];
}): Promise<string[]> {
  const { text, sessionId, workspacePath, workspaceIdentity, services, personas } = params;
  const sessionService = services.zcodeSessionService;
  if (!sessionService || !text.includes("@")) return [];

  const enabledPersonas = personas.filter((p) => p.name.trim());
  let memberNames: string[] = [...(params.existingMemberNames ?? [])];
  let memberListKnown = params.existingMemberNames !== undefined;
  const ensureMemberList = async (): Promise<void> => {
    if (memberListKnown) return;
    try {
      const result = await sessionService.memberList({
        sessionId,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
      });
      memberNames = result.members.filter((m) => !m.removed).map((m) => m.memberName);
    } catch {
      /* 列表失败按无成员处理：仍可为已命中角色尝试建成员。 */
    }
    memberListKnown = true;
  };
  await ensureMemberList();

  const known = [...enabledPersonas.map((p) => p.name), ...memberNames];
  const mentioned = extractMentionedNames(text, known);
  if (mentioned.length === 0) return [];

  const ensured: string[] = [];
  for (const name of mentioned) {
    if (memberNames.some((m) => m.toLowerCase() === name.toLowerCase())) {
      ensured.push(name);
      continue;
    }
    const persona = enabledPersonas.find((p) => p.name === name);
    try {
      const created = await sessionService.createMember({
        sessionId,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        memberName: name,
        ...(persona?.description ? { duty: persona.description } : {}),
        ...(persona?.id ? { personaId: persona.id } : {}),
      });
      ensured.push(created.memberName);
      memberNames.push(created.memberName);
    } catch {
      /* 建成员失败：不阻断发送，注记里也不会出现该名字。 */
    }
  }
  return ensured;
}