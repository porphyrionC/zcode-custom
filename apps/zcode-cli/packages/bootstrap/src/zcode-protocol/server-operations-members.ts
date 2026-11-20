/* eslint-disable max-lines -- 成员协作 ops 与主 session ops 共享同一 server context/快照辅助，集中维护。 */
// ── 成员协作（3a）────────────────────────────────────────────────────────────────────
// 成员 = 主会话按需创建的持久 member_child 子会话（deva 的 member 语义）。
// 名单事实源 = session 表（parent_id + member_name）；移除只打 member_removed 标记，会话保留。
// 派发 = host 往成员会话 eventStore 追加一条带 ⟦member:task⟧ 标记的 user 消息并立即起轮；
// 成员轮次终态经既有事件投影天然可见；member_status 直接读成员会话消息取最近结论。
import {
  zcodeMemberCreateParamsSchema,
  zcodeMemberListParamsSchema,
  zcodeMemberListResultSchema,
  zcodeMemberCreateResultSchema,
  zcodeMemberSendParamsSchema,
  zcodeMemberSendResultSchema,
  zcodeMemberStopParamsSchema,
  zcodeMemberStopResultSchema,
  zcodeMemberStatusParamsSchema,
  zcodeMemberStatusResultSchema,
} from "@zcode/shared";
import {
  createSessionEvent,
  SessionEventType,
  type ProjectId,
  type SessionId,
  type TraceId,
} from "@zcode/contracts";
import {
  ProtocolRequestError,
  parseParams,
  requireSession,
  type ZCodeProtocolAgentServerContext,
} from "./server-types.js";
import { materializeSessionRecord } from "./server-operations.js";
import { createSessionId } from "@zcode/contracts";
import { projectIdFromDirectory } from "../app/paths.js";

export const MEMBER_TASK_MARKER = "⟦member:task⟧";
/** 单主会话成员上限（含已移除）。 */
export const MAX_MEMBERS = 10;
/**
 * reportToMe 唤醒：派发时登记「完成后要唤醒主会话」，成员轮终态（TurnComplete/TurnError）
 * 时向主会话 runtime 投递后台通知（与后台任务完成同一投递通道：主会话 busy 时随下一步
 * 工具结果送达，idle 时自动起轮），随后清除登记。
 */
const pendingMemberReports = new Map<string, { task: string; reportToMe: boolean }>();
const memberReportSubscriptions = new Map<string, { dispose?: () => void } | (() => void)>();

function memberTaskMessage(task: string, note: string, firstDispatch: boolean): string {
  const lines = [`${MEMBER_TASK_MARKER}【主会话派来的任务】${task}`, "", "【任务说明】", note];
  if (firstDispatch) {
    lines.push(
      "",
      "【背景】你是主会话按需创建的项目成员，最终回复会以你的名字直接显示给用户；",
      "把任务做完并验证，然后直接写结论：做了什么、改了哪些文件（路径）、验证情况、遗留问题。",
    );
  }
  return lines.join("\n");
}

export async function createMemberOperation(
  context: ZCodeProtocolAgentServerContext,
  rawParams: unknown,
): Promise<unknown> {
  const params = parseParams(zcodeMemberCreateParamsSchema, rawParams);
  const mainRecord = requireSession(context, params.sessionId);
  const memberName = params.memberName.replace(/^@+/, "").trim();
  if (!memberName || memberName.length > 16 || /[\s@]/.test(memberName)) {
    throw new ProtocolRequestError(-32602, "member name invalid (2~16 chars, no @ or whitespace)");
  }
  const store = context.deps.sessionStore;
  if (!store) throw new ProtocolRequestError(-32602, "session store unavailable");

  const allMembers = (await store.listSessions({ taskTypes: ["member_child"] })).filter(
    (info) => info.parentID === mainRecord.app.sessionId && !info.time?.deleted,
  );
  const prior = allMembers.find(
    (info) => (info.memberName ?? "").toLowerCase() === memberName.toLowerCase(),
  );
  const duty = (params.duty ?? "").trim();
  if (prior) {
    // 同名恢复：清移除标记、补职责。
    if (prior.memberRemoved) {
      await store.updateSession({
        id: prior.id,
        memberRemoved: false,
        memberDuty: duty || prior.memberDuty,
      });
    }
    context.assertServing?.();
    return zcodeMemberCreateResultSchema.parse({
      memberSessionId: prior.id,
      memberName: prior.memberName ?? memberName,
      duty: duty || prior.memberDuty || "",
      ...(prior.personaId ? { personaId: prior.personaId } : {}),
      restored: true,
    });
  }
  const activeCount = allMembers.filter((info) => !info.memberRemoved).length;
  if (activeCount >= MAX_MEMBERS) {
    throw new ProtocolRequestError(-32602, `member limit reached (${MAX_MEMBERS})`);
  }

  const memberId = createSessionId();
  const memberRecord = await materializeSessionRecord(
    context,
    {
      sessionId: memberId,
      mode: mainRecord.app.getMode(),
      parentSessionId: mainRecord.app.sessionId,
      taskType: "member_child",
      workspace: mainRecord.workspace,
    },
    memberId as SessionId,
    false,
    { kind: "inherit", parent: mainRecord },
  );
  context.sessions.set(memberId, memberRecord);
  await store.createSession({
    id: memberId as SessionId,
    projectID: projectIdFromDirectory(mainRecord.workspace.workspacePath) as ProjectId,
    parentID: mainRecord.app.sessionId,
    taskType: "member_child",
    slug: memberId.slice(0, 40),
    directory: mainRecord.workspace.workspacePath,
    title: memberName,
    titleSource: "custom",
    ...(params.personaId ? { personaId: params.personaId } : {}),
    memberName,
    memberDuty: duty,
    version: context.deps.version ?? "0.0.0-dev",
  });
  context.assertServing?.();
  return zcodeMemberCreateResultSchema.parse({
    memberSessionId: memberId,
    memberName,
    duty,
    ...(params.personaId ? { personaId: params.personaId } : {}),
    restored: false,
  });
}

export async function memberSendOperation(
  context: ZCodeProtocolAgentServerContext,
  rawParams: unknown,
): Promise<unknown> {
  const params = parseParams(zcodeMemberSendParamsSchema, rawParams);
  const mainRecord = requireSession(context, params.sessionId);
  const memberRecord = context.sessions.get(params.memberSessionId);
  const store = context.deps.sessionStore;
  if (!memberRecord || !store) throw new ProtocolRequestError(-32602, "member session not found");
  const info = await store.getSession(params.memberSessionId as SessionId);
  if (!info || info.parentID !== mainRecord.app.sessionId || info.memberRemoved) {
    throw new ProtocolRequestError(-32602, "not a member of this conversation");
  }

  const firstDispatch = (await store.messages({ sessionID: params.memberSessionId as SessionId }))
    .length === 0;
  const content = memberTaskMessage(params.task, params.message, firstDispatch);

  // 派发 = eventStore 追加任务消息（持久 + ingest 投影）→ 立即起成员轮（后台，不阻塞主会话）。
  const event = createSessionEvent(
    SessionEventType.UserMessage,
    memberRecord.app.sessionId as SessionId,
    { text: content, role: "user", source: "member_dispatch" },
    { traceId: String(mainRecord.traceContext.traceId) as TraceId },
  );
  const persisted = await memberRecord.eventStore.append(event);
  context.v4Gateway?.ingest(params.memberSessionId, persisted);
  // reportToMe 登记 + 成员轮终态订阅（同一成员只订阅一次）。
  pendingMemberReports.set(params.memberSessionId, {
    task: params.task,
    reportToMe: params.reportToMe === true,
  });
  ensureMemberReportSubscription(context, memberRecord, mainRecord, params.memberSessionId);
  void memberRecord.app
    .submitPrompt(content)
    .catch((error: unknown) => {
      context.logger?.warn("member dispatch turn failed", {
        error: error instanceof Error ? error.message : String(error),
        memberSessionId: params.memberSessionId,
      });
    });
  context.assertServing?.();
  return zcodeMemberSendResultSchema.parse({ accepted: true, dispatched: "started" });
}

export async function memberStopOperation(
  context: ZCodeProtocolAgentServerContext,
  rawParams: unknown,
): Promise<unknown> {
  const params = parseParams(zcodeMemberStopParamsSchema, rawParams);
  const mainRecord = requireSession(context, params.sessionId);
  const memberRecord = context.sessions.get(params.memberSessionId);
  if (!memberRecord) throw new ProtocolRequestError(-32602, "member session not found");
  const store = context.deps.sessionStore;
  if (store) {
    const info = await store.getSession(params.memberSessionId as SessionId);
    if (!info || info.parentID !== mainRecord.app.sessionId) {
      throw new ProtocolRequestError(-32602, "not a member of this conversation");
    }
  }
  memberRecord.app.runtime?.stopActiveForegroundExecution?.({ reason: "member stopped by main session" });
  context.assertServing?.();
  return zcodeMemberStopResultSchema.parse({ stopped: true });
}

export async function memberStatusOperation(
  context: ZCodeProtocolAgentServerContext,
  rawParams: unknown,
): Promise<unknown> {
  const params = parseParams(zcodeMemberStatusParamsSchema, rawParams);
  const mainRecord = requireSession(context, params.sessionId);
  const store = context.deps.sessionStore;
  if (!store) throw new ProtocolRequestError(-32602, "session store unavailable");
  const info = await store.getSession(params.memberSessionId as SessionId);
  if (!info || info.parentID !== mainRecord.app.sessionId) {
    throw new ProtocolRequestError(-32602, "not a member of this conversation");
  }
  const memberRecord = context.sessions.get(params.memberSessionId);
  const running = memberRecord?.app.runtime.getActiveTurnInfo?.() != null;
  const messages = await store.messages({ sessionID: params.memberSessionId as SessionId });
  let lastConclusion: string | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.info.role !== "assistant") continue;
    const text = message.parts
      .filter((part) => part.type === "text")
      .map((part) => (part as { text?: string }).text ?? "")
      .join("\n")
      .trim();
    if (text) {
      lastConclusion = text.length > 3000 ? `${text.slice(0, 3000)}…` : text;
      break;
    }
  }
  context.assertServing?.();
  return zcodeMemberStatusResultSchema.parse({
    memberSessionId: params.memberSessionId,
    memberName: info.memberName ?? info.title,
    duty: info.memberDuty ?? "",
    running,
    ...(lastConclusion ? { lastConclusion } : {}),
  });
}

export async function memberListOperation(
  context: ZCodeProtocolAgentServerContext,
  rawParams: unknown,
): Promise<unknown> {
  const params = parseParams(zcodeMemberListParamsSchema, rawParams);
  const mainRecord = requireSession(context, params.sessionId);
  const store = context.deps.sessionStore;
  if (!store) throw new ProtocolRequestError(-32602, "session store unavailable");
  const all = (await store.listSessions({ taskTypes: ["member_child"] })).filter(
    (info) => info.parentID === mainRecord.app.sessionId && !info.time?.deleted,
  );
  const members = [];
  for (const info of all) {
    const record = context.sessions.get(info.id);
    const running = record?.app.runtime.getActiveTurnInfo?.() != null;
    let lastConclusion: string | undefined;
    let lastStatus: "done" | "stopped" | "failed" | undefined;
    const messages = await store.messages({ sessionID: info.id });
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message.info.role !== "assistant") continue;
      const text = message.parts
        .filter((part) => part.type === "text")
        .map((part) => (part as { text?: string }).text ?? "")
        .join(String.fromCharCode(10))
        .trim();
      if (text) {
        lastConclusion = text.length > 400 ? `${text.slice(0, 400)}…` : text;
        lastStatus =
          (message.info as { lastOutcome?: string }).lastOutcome === "error"
            ? "failed"
            : (message.info as { lastOutcome?: string }).lastOutcome === "interrupted"
              ? "stopped"
              : "done";
        break;
      }
    }
    members.push({
      memberSessionId: info.id,
      memberName: info.memberName ?? info.title,
      duty: info.memberDuty ?? "",
      removed: info.memberRemoved === true,
      running,
      ...(lastConclusion ? { lastConclusion } : {}),
      ...(lastStatus ? { lastStatus } : {}),
    });
  }
  context.assertServing?.();
  return zcodeMemberListResultSchema.parse({ members });
}

/** 成员轮终态 → 若 reportToMe，向主会话投递后台通知并唤醒。 */
function ensureMemberReportSubscription(
  context: ZCodeProtocolAgentServerContext,
  memberRecord: ReturnType<typeof requireSession>,
  mainRecord: ReturnType<typeof requireSession>,
  memberSessionId: string,
): void {
  if (memberReportSubscriptions.has(memberSessionId)) return;
  const subscription = memberRecord.app.runtime.subscribeEvents({
    onSessionEvent: (event) => {
      if (
        event.type !== SessionEventType.TurnComplete &&
        event.type !== SessionEventType.TurnError
      ) {
        return;
      }
      const pending = pendingMemberReports.get(memberSessionId);
      pendingMemberReports.delete(memberSessionId);
      if (!pending?.reportToMe) return;
      const payload = event.payload as { resultType?: string } | undefined;
      const failed =
        event.type === SessionEventType.TurnError ||
        payload?.resultType === "cancelled" ||
        payload?.resultType === "error";
      const statusText = failed
        ? event.type === SessionEventType.TurnError
          ? "执行出错"
          : "被中止"
        : "已完成";
      try {
        mainRecord.app.runtime.enqueueBackgroundTaskNotification({
          text:
            `[成员回报] 成员 ${memberSessionId.slice(0, 12)}… ${statusText}任务「${pending.task}」。` +
            (failed
              ? "成员本轮未正常完成，请判断是否需要补救或告知用户。"
              : "请调用 MemberStatus 获取结论并据此回复用户。"),
          toolName: "MemberReport",
          traceContext: mainRecord.traceContext,
        });
        context.logger?.info("member report notification queued", {
          memberSessionId,
          task: pending.task,
        });
      } catch (error) {
        context.logger?.warn("member report notification failed", {
          error: error instanceof Error ? error.message : String(error),
          memberSessionId,
        });
      }
    },
  });
  memberReportSubscriptions.set(memberSessionId, subscription as unknown as { dispose(): void });
}
