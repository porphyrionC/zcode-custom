// ── MemberPort 协议实现（3a）─────────────────────────────────────────────────────
// 把 CLI member 工具的 MemberPort 请求桥接到 member/* 协议 op（跨会话编排权威在
// server-operations-members.ts）。端口绑定单个主会话（member 工具只在主会话注册）。
import type { MemberPort } from "@zcode/contracts";
import { zcodeProtocolMethods } from "@zcode/shared";
import { createSessionEvent, SessionEventType, type SessionId, type TraceId } from "@zcode/contracts";
import type { ZCodeProtocolAgentServerContext } from "./server-types.js";
import { MEMBER_TASK_MARKER, MAX_MEMBERS } from "./server-operations-members.js";

export function createProtocolMemberPort(
  context: ZCodeProtocolAgentServerContext,
  mainSessionId: SessionId,
  mainIdRef: { current?: string },
): MemberPort {
  const mainId = (): SessionId => (mainIdRef.current ?? mainSessionId) as SessionId;

  const requireMemberRecord = (memberSessionId: string) => {
    const record = context.sessions.get(memberSessionId);
    if (!record) throw new Error("member session not found");
    return record;
  };

  return {
    async create({ memberName, duty, personaId, pickFolder: _pickFolder }) {
      const client = await context.requestClient;
      void client;
      // 直接复用协议 op 的编排逻辑：经 JSON-RPC 自调用太绕，这里直接 import 调用。
      const { createMemberOperation } = await import("./server-operations-members.js");
      const result = (await createMemberOperation(context, {
        sessionId: mainId(),
        memberName,
        ...(duty ? { duty } : {}),
        ...(personaId ? { personaId } : {}),
      })) as { memberSessionId: string; memberName: string; duty: string; restored: boolean };
      return result;
    },

    async send({ memberSessionId, task, message, reportToMe }) {
      const memberRecord = requireMemberRecord(memberSessionId);
      const mainRecord = context.sessions.get(mainId());
      if (!mainRecord) return { accepted: false, error: "main session not found" };
      const store = context.deps.sessionStore;
      const firstDispatch = store
        ? ((await store.messages({ sessionID: memberSessionId as SessionId })).length === 0)
        : false;
      const lines = [
        `${MEMBER_TASK_MARKER}【主会话派来的任务】${task}`,
        "",
        "【任务说明】",
        message,
      ];
      if (firstDispatch) {
        lines.push(
          "",
          "【背景】你是主会话按需创建的项目成员，最终回复会以你的名字直接显示给用户；",
          "把任务做完并验证，然后直接写结论：做了什么、改了哪些文件（路径）、验证情况、遗留问题。",
        );
      }
      if (reportToMe) {
        lines.push("", "【回报方式】完成后不要直接回复用户；把结论写成最终回复，交给主会话处理。");
      }
      const content = lines.join("\n");
      const event = createSessionEvent(
        SessionEventType.UserMessage,
        memberRecord.app.sessionId as SessionId,
        { text: content, role: "user", source: "member_dispatch" },
        { traceId: String(mainRecord.traceContext.traceId) as TraceId },
      );
      const persisted = await memberRecord.eventStore.append(event);
      context.v4Gateway?.ingest(memberSessionId, persisted);
      void memberRecord.app
        .submitPrompt(content)
        .catch((error: unknown) => {
          context.logger?.warn("member port dispatch turn failed", {
            error: error instanceof Error ? error.message : String(error),
            memberSessionId,
          });
        });
      return { accepted: true };
    },

    async stop({ memberSessionId }) {
      const memberRecord = requireMemberRecord(memberSessionId);
      memberRecord.app.runtime?.stopActiveForegroundExecution?.({
        reason: "member stopped via MemberStop tool",
      });
      return { stopped: true };
    },

    async list() {
      const store = context.deps.sessionStore;
      if (!store) return { members: [], error: "session store unavailable" };
      const all = (await store.listSessions({ taskTypes: ["member_child"] })).filter(
        (info) => info.parentID === mainId() && !info.time?.deleted,
      );
      if (all.length > MAX_MEMBERS) {
        // 理论不可达（create op 有上限）；防御性截断。
        all.length = MAX_MEMBERS;
      }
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
            .join("\n")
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
      return { members };
    },
  };
}
