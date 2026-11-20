/**
 * 成员协作端口（3a）：CLI member 工具经此跨会话编排成员子会话。
 * 协议 server（bootstrap）实现并注入 tool context；缺省则 member 工具报能力缺席——
 * 与 automationPort/offPeakPort 同一注入语义。
 */
export interface MemberPortListEntry {
  memberSessionId: string;
  memberName: string;
  duty: string;
  removed: boolean;
  running: boolean;
  /** 最近一次任务标题（运行中或有记录时）。 */
  task?: string;
  lastConclusion?: string;
  lastStatus?: "done" | "stopped" | "failed";
}

export interface MemberPort {
  /** 在当前（主）会话下创建或恢复同名成员；返回成员会话 id。 */
  create(input: {
    memberName: string;
    duty?: string;
    personaId?: string;
    pickFolder?: boolean;
  }): Promise<{ memberSessionId: string; memberName: string; duty: string; restored: boolean; error?: string }>;
  /** 把任务派给成员：追加任务消息并立即起成员轮。 */
  send(input: { memberSessionId: string; task: string; message: string; reportToMe?: boolean }): Promise<{
    accepted: boolean;
    error?: string;
  }>;
  /** 中止成员当前轮。 */
  stop(input: { memberSessionId: string }): Promise<{ stopped: boolean; error?: string }>;
  /** 列出本会话的成员与状态。 */
  list(): Promise<{ members: MemberPortListEntry[]; error?: string }>;
}
