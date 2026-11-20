// ============================================================
// Member 工具（3a）：主会话的 create/send/stop/status。
// 成员 = 主会话按需创建的持久 member_child 子会话；经 MemberPort 跨会话编排，
// 端口缺席（非交互主会话/未装配）时报能力缺席，与 automationPort 同语义。
// ============================================================
import {
  createCoreError,
  CoreErrorType,
  MemberCreateInputJsonSchema,
  MemberCreateInputSchema,
  MemberCreateOutputJsonSchema,
  MemberCreateOutputSchema,
  MemberSendInputJsonSchema,
  MemberSendInputSchema,
  MemberSendOutputJsonSchema,
  MemberSendOutputSchema,
  MemberStopInputJsonSchema,
  MemberStopInputSchema,
  MemberStopOutputJsonSchema,
  MemberStopOutputSchema,
  MemberStatusInputJsonSchema,
  MemberStatusInputSchema,
  MemberStatusOutputJsonSchema,
  MemberStatusOutputSchema,
} from "@zcode/contracts";
import type { ToolEntry, ToolHandler } from "../types.js";

const MEMBER_CREATE_INPUT = MemberCreateInputSchema;
const MEMBER_CREATE_OUTPUT = MemberCreateOutputSchema;

const MEMBER_SEND_INPUT = MemberSendInputSchema;
const MEMBER_SEND_OUTPUT = MemberSendOutputSchema;

const MEMBER_STOP_INPUT = MemberStopInputSchema;
const MEMBER_STOP_OUTPUT = MemberStopOutputSchema;

const MEMBER_STATUS_INPUT = MemberStatusInputSchema;
const MEMBER_STATUS_OUTPUT = MemberStatusOutputSchema;

const MAX_MEMBER_OUTPUT_BYTES = 32_000;

const memberCapabilityMissing = (): never => {
  throw createCoreError(CoreErrorType.ConfigurationError, "MemberPort is not configured for this session", {
    context: { tools: "MemberCreate/MemberSend/MemberStop/MemberStatus" },
  });
};

export const memberCreateHandler: ToolHandler = async (input, context) => {
  const { memberName, duty, pickFolder } = MEMBER_CREATE_INPUT.parse(input);
  const port = context.memberPort ?? memberCapabilityMissing();
  const result = await port.create({ memberName, duty, pickFolder });
  if (result.error) {
    throw createCoreError(CoreErrorType.UnknownError, result.error, { context: { memberName } });
  }
  const out = MEMBER_CREATE_OUTPUT.parse({
    memberSessionId: result.memberSessionId,
    memberName: result.memberName,
    duty: result.duty,
    restored: result.restored,
  });
  const note = result.restored
    ? `已恢复之前移除的成员「${result.memberName}」：它用的还是原来的会话，之前的上下文都还在。用 MemberSend 给它派任务。`
    : `已添加成员「${result.memberName}」：${result.duty || "（未写职责）"}。用 MemberSend 给它派任务；完成后它会以自己的名字直接回复用户（MemberSend 的 reportToMe 设为 true 时改为唤醒你处理）。`;
  return { ...out, modelContent: note, tokens: Math.ceil(note.length / 4) };
};

export const memberSendHandler: ToolHandler = async (input, context) => {
  const { memberSessionId, task, message, reportToMe } = MEMBER_SEND_INPUT.parse(input);
  const port = context.memberPort ?? memberCapabilityMissing();
  const result = await port.send({ memberSessionId, task, message, reportToMe });
  if (result.error) {
    throw createCoreError(CoreErrorType.UnknownError, result.error, { context: { memberSessionId } });
  }
  const note =
    `已交给成员（${memberSessionId.slice(0, 12)}…），它在后台工作。` +
    (reportToMe
      ? "完成后系统会唤醒你处理结果；"
      : "完成后它会以自己的名字直接回复用户，不必转述；") +
    "在它完成之前不要等待、轮询或猜测结果，可以接着派其他成员或先简短回复用户。";
  return { accepted: true, modelContent: note, tokens: Math.ceil(note.length / 4) };
};

export const memberStopHandler: ToolHandler = async (input, context) => {
  const { memberSessionId } = MEMBER_STOP_INPUT.parse(input);
  const port = context.memberPort ?? memberCapabilityMissing();
  const result = await port.stop({ memberSessionId });
  if (result.error) {
    throw createCoreError(CoreErrorType.UnknownError, result.error, { context: { memberSessionId } });
  }
  const note = result.stopped
    ? "已中止该成员当前的任务。"
    : "该成员当前没有进行中的任务。";
  return { stopped: result.stopped, modelContent: note, tokens: Math.ceil(note.length / 4) };
};

export const memberStatusHandler: ToolHandler = async (input, context) => {
  MEMBER_STATUS_INPUT.parse(input);
  const port = context.memberPort ?? memberCapabilityMissing();
  const { members } = await port.list();
  if (members.length === 0) {
    return { members: [], modelContent: "本对话还没有成员。用 MemberCreate 创建。", tokens: 16 };
  }
  const lines = members.map((m: { memberName: string; duty: string; running: boolean; task?: string; lastConclusion?: string }) => {
    const state = m.running
      ? `工作中${m.task ? `：${m.task}` : ""}`
      : m.lastConclusion
        ? `空闲（最近结论：${m.lastConclusion.slice(0, 200)}${m.lastConclusion.length > 200 ? "…" : ""}）`
        : "空闲（还没有交过结论）";
    return `【${m.memberName}】${m.duty || "（未写职责）"}：${state}`;
  });
  const note = lines.join("\n\n");
  return {
    members: members.map((m: { memberSessionId: string; memberName: string; duty: string; removed: boolean; running: boolean; lastConclusion?: string }) => ({
      memberSessionId: m.memberSessionId,
      memberName: m.memberName,
      duty: m.duty,
      removed: m.removed,
      running: m.running,
      ...(m.lastConclusion ? { lastConclusion: m.lastConclusion } : {}),
    })),
    modelContent: note,
    tokens: Math.ceil(note.length / 4),
  };
};

function memberEntry(
  name: string,
  description: string,
  inputJsonSchema: unknown,
  outputJsonSchema: unknown,
  inputSchema: unknown,
  outputSchema: unknown,
  handler: ToolHandler,
): ToolEntry {
  return {
    capability: description,
    metadata: {
      shouldDefer: false,
      name,
      searchHint: description,
      description,
      readOnly: name === "MemberStatus",
      destructive: name === "MemberStop",
      concurrentSafe: false,
      timeoutMs: 30_000,
      sideEffectScope: "session",
      riskLevel: "low",
      needsApproval: false,
    },
    handler,
    inputSchema: inputJsonSchema,
    outputSchema: outputJsonSchema,
    runtimeInputSchema: inputSchema,
    runtimeOutputSchema: outputSchema,
    permission: {
      permission: `member.${name.toLowerCase()}`,
      reason: "Member tools coordinate member sub-sessions of the current conversation",
      riskLevel: "low",
      sideEffectScope: "session",
      needsApproval: false,
      patternSources: ["toolName"],
      alwaysAllowPatternSources: ["toolName"],
      denyPriority: "beforeAsk",
    },
    resultBudget: {
      maxInlineBytes: MAX_MEMBER_OUTPUT_BYTES,
      maxModelBytes: MAX_MEMBER_OUTPUT_BYTES,
      strategy: "truncate",
      preview: { maxBytes: 4000, direction: "head" },
    },
    timeout: { defaultMs: 30_000, maxMs: 30_000, allowCallOverride: false },
    cancellation: {
      supported: true,
      cleanup: "none",
      userVisibleMessage: `${name} was cancelled before it finished`,
    },
    trace: {
      required: true,
      propagateToAdapters: false,
      recordInput: "summary",
      recordOutput: "summary",
    },
  } as unknown as ToolEntry;
}

export const memberCreateToolEntry: ToolEntry = memberEntry(
  "MemberCreate",
  "Create a member sub-session for this conversation to own one part of the project",
  MemberCreateInputJsonSchema,
  MemberCreateOutputJsonSchema,
  MEMBER_CREATE_INPUT,
  MEMBER_CREATE_OUTPUT,
  memberCreateHandler,
);

export const memberSendToolEntry: ToolEntry = memberEntry(
  "MemberSend",
  "Dispatch a task to a member; it works in its own session and reports back",
  MemberSendInputJsonSchema,
  MemberSendOutputJsonSchema,
  MEMBER_SEND_INPUT,
  MEMBER_SEND_OUTPUT,
  memberSendHandler,
);

export const memberStopToolEntry: ToolEntry = memberEntry(
  "MemberStop",
  "Stop the current task of a member",
  MemberStopInputJsonSchema,
  MemberStopOutputJsonSchema,
  MEMBER_STOP_INPUT,
  MEMBER_STOP_OUTPUT,
  memberStopHandler,
);

export const memberStatusToolEntry: ToolEntry = memberEntry(
  "MemberStatus",
  "List members of this conversation with their state and latest conclusions",
  MemberStatusInputJsonSchema,
  MemberStatusOutputJsonSchema,
  MEMBER_STATUS_INPUT,
  MEMBER_STATUS_OUTPUT,
  memberStatusHandler,
);
