import {
  SESSION_MEMO_EVIDENCE_TYPES,
  SessionMemoCurationReportSchema,
  ModelApiOperation,
  toSessionMemoSummary,
  type SessionMemo,
  type Model,
  type SessionMemoCurationFocus,
  type SessionMemoCurationReceipt,
  type SessionMemoCurationReport,
  type SessionMemoEvidence,
  type SessionMemoEvidenceType,
  type SessionMemoPort,
  type SessionMemoUpsertInput,
  type TraceContext,
} from "@zcode/contracts";
import type { RuntimeMessageEntry } from "../../agent/message-history.js";
import type { AgentRuntimeInternal } from "../internal.js";
import { createRuntimeModel } from "../methods/runtime-model.js";
import { createRefreshRuntimeHeadersBeforeModelAttempt } from "../methods/model-runtime-headers.js";
import { prepareRuntimeProviderRequest } from "./runtime-provider-request-messages.js";
import { estimateRuntimeEntryTokens } from "./compact-selection.js";
import { runWithModelInvocationContext, traceContextToLogContext } from "../deps.js";

const CURATION_TIMEOUT_MS = 60_000;
const CURATION_MAX_OUTPUT_TOKENS = 8_000;
const CURATION_INDEX_LIMIT = 30;

export function createSessionMemoPort(runtime: AgentRuntimeInternal): SessionMemoPort {
  return {
    curate: (input) => runSessionMemoCuration(runtime, input),
  };
}

export async function runSessionMemoCuration(
  runtime: AgentRuntimeInternal,
  input: {
    reason?: string;
    focus?: SessionMemoCurationFocus;
    model?: Model;
    maxInputTokens?: number;
    abortSignal?: AbortSignal;
    traceContext?: TraceContext;
  },
): Promise<SessionMemoCurationReceipt> {
  const store = runtime.sessionStore;
  if (!store?.readSessionMemos || !store.upsertSessionMemos) {
    throw new Error("Session store does not implement session memo methods");
  }

  const traceContext = input.traceContext ?? runtime.rootTraceContext;
  const existing = await store.readSessionMemos({
    sessionID: runtime.sessionId,
    statuses: ["open", "resolved"],
    limit: CURATION_INDEX_LIMIT,
  });
  const providerEntries = trimEntriesForCuration(
    trimHistoryBeforeUnresolvedToolCall(runtime.messageHistory.borrowReadOnlyRuntimeEntries()),
    input.maxInputTokens,
  );
  const model =
    input.model ??
    createRuntimeModel(runtime, {
      selection: runtime.getSessionModelSelection(),
    });
  const prompt = buildSessionMemoCurationPrompt({
    existing,
    reason: input.reason,
    focus: input.focus,
  });
  const prepared = prepareRuntimeProviderRequest(runtime, {
    applyCacheControl: true,
    entries: providerEntries,
    model,
    prompt,
    tools: [],
  });
  const timeoutSignal = AbortSignal.timeout(CURATION_TIMEOUT_MS);
  const abortSignal = input.abortSignal
    ? AbortSignal.any([input.abortSignal, timeoutSignal])
    : timeoutSignal;

  const result = await runWithModelInvocationContext(
    {
      metadata: {
        ...traceContextToLogContext(traceContext),
        querySource: "session_memo_curation",
        skipTranscript: true,
      },
      modelCall: {
        operation: ModelApiOperation.SessionMemoCuration,
      },
      traceContext,
      refreshRuntimeHeadersBeforeAttempt: createRefreshRuntimeHeadersBeforeModelAttempt(runtime, {
        abortSignal,
        model,
        traceContext,
      }),
    },
    () =>
      model.generateText({
        abortSignal,
        messages: prepared.request.messages,
        options: { maxOutputTokens: CURATION_MAX_OUTPUT_TOKENS },
        tools: [],
      }),
  );

  let report: SessionMemoCurationReport;
  try {
    report = parseSessionMemoCurationReport(result.text);
  } catch (error) {
    // Provider 原始 zod issue 很长且不适合直接展示给用户；详细原因只进日志。
    runtime.logger?.warn("Session memo curation report invalid", {
      error: error instanceof Error ? error.message : String(error),
      event: "session_memo.curation_report_invalid",
      module: "core.runtime",
    });
    throw new Error("Session memo curator returned an invalid report; no memos were written.");
  }
  const applied = await applyCurationReport(runtime, report);
  runtime.lastMemoCurationReport = {
    ...report,
    completedAt: Date.now(),
    ...(input.reason ? { reason: input.reason } : {}),
  };

  return applied;
}

/**
 * MemoCurate 常由会话历史里的 tool_use 触发，此时该调用自己的 tool_result 还没写入。
 * 辅助请求若原样复述这段历史，provider 会以 "tool result is missing" 整体拒绝，
 * 所以在这里截断到第一个未配对的 assistant tool_use 之前。
 */
export function trimHistoryBeforeUnresolvedToolCall(
  entries: readonly RuntimeMessageEntry[],
): RuntimeMessageEntry[] {
  const resolvedToolCallIds = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === "attachment") continue;
    const { message } = entry;
    if (message.role === "tool" && message.toolCallId) {
      resolvedToolCallIds.add(message.toolCallId);
    }
  }

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!entry || entry.kind === "attachment") continue;
    const { message } = entry;
    if (message.role !== "assistant" || !message.toolCalls?.length) continue;
    if (message.toolCalls.every((call) => resolvedToolCallIds.has(call.id))) continue;
    return entries.slice(0, index);
  }

  return [...entries];
}

/**
 * 增强压缩常发生在上下文接近上限时；curator 自己也必须放得下。
 * 保留最早的真实用户输入（原始任务）与最近的上下文，中间部分交给已有 memo index。
 */
export function trimEntriesForCuration(
  entries: readonly RuntimeMessageEntry[],
  maxInputTokens: number | undefined,
): RuntimeMessageEntry[] {
  if (!maxInputTokens || maxInputTokens <= 0) return [...entries];
  if (estimateRuntimeEntryTokens(entries) <= maxInputTokens) return [...entries];

  const firstUserEntry = entries.find(
    (entry) =>
      entry.kind !== "attachment" &&
      entry.message.role === "user" &&
      !entry.metadata?.source,
  );
  const tail: RuntimeMessageEntry[] = [];
  let total = 0;
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (!entry) continue;
    const cost = estimateRuntimeEntryTokens([entry]);
    if (tail.length > 0 && total + cost > maxInputTokens) break;
    tail.push(entry);
    total += cost;
  }
  tail.reverse();

  if (
    firstUserEntry &&
    !tail.includes(firstUserEntry) &&
    estimateRuntimeEntryTokens([firstUserEntry]) < Math.max(1_000, maxInputTokens / 4)
  ) {
    const firstCost = estimateRuntimeEntryTokens([firstUserEntry]);
    // 只保留最早任务，不因为再塞入一条而明显超出预算。
    if (total + firstCost <= maxInputTokens * 1.1) {
      return [firstUserEntry, ...tail];
    }
  }
  return tail;
}

export function buildSessionMemoCurationPrompt(input: {
  existing: readonly SessionMemo[];
  reason?: string;
  focus?: SessionMemoCurationFocus;
}): string {
  const existingIndex =
    input.existing.length > 0
      ? input.existing
          .map(
            (memo) =>
              `[${memo.id}] v${memo.version} ${memo.title} — ${memo.description} (${memo.status}, ${memo.priority})`,
          )
          .join("\n")
      : "(none yet)";

  return [
    "You are the session memo curator for this coding session. Your only job is to maintain the session memo store. Do not continue the user's task. Do not call tools.",
    "",
    "A memo is a small note that future-you will read after context compaction. Record only information whose loss would cause rework or a wrong decision:",
    "- decisions and why, including rejected alternatives",
    "- explicit user constraints and preferences, preferably quoted",
    "- failed approaches and 'do not retry' knowledge",
    "- environment quirks, exact errors, commands, and file paths or line numbers that are hard to rediscover",
    "- open questions and the next step",
    "",
    "Do not record:",
    "- file contents or anything cheaply re-read from the repository",
    "- transient tool output that no longer matters",
    "- narration of the current task; compaction preserves the most recent round",
    "- secrets, credentials, tokens, or personal data",
    "",
    "Every memo must include evidence (tool call id, file path/lines, or user message) and a description that tells future-you when to read it. Prefer updating an existing memo over creating a duplicate; use its id. Mark a memo resolved only when you can state the resolution evidence. If nothing is worth saving, return an empty memos array.",
    "",
    "Existing memos (id, version, title — description):",
    existingIndex,
    "",
    "Compaction policy: auto-compaction keeps the most recent assistant round verbatim and re-injects recently read files. Older detail is lost. The memo index is injected separately after compaction, so do not repeat the whole index.",
    "",
    ...(input.focus === "enhanced_compact"
      ? [
          "Enhanced compaction focus (user explicitly requested):",
          "- the current task goal, current status, and the next concrete step",
          "- decisions and user constraints that must survive even if the summary drops detail",
          "- open blockers, failed approaches, and exact files/commands/errors needed to continue",
          "- if losing it would cause rework, record it",
          "",
        ]
      : []),
    input.reason ? `Reason to curate now: ${input.reason}` : "Reason to curate now: scheduled memo maintenance.",
    "",
    "Return ONLY one JSON object inside <memo_curation> tags. Field notes: id is optional and only for updating an existing memo; expectedVersion is the v number shown in the existing index; status is open | resolved | superseded | archived; priority is high | medium | low; resolution is required when status is resolved; supersedes is a memo id. Evidence type must be exactly one of: tool_call | file | message | user | other. Use \"user\" for a user statement and \"message\" for a cited conversation message; never use \"user_message\". Use this shape:",
    `<memo_curation>`,
    `{`,
    `  "memos": [`,
    `    {`,
    `      "id": "m3",`,
    `      "expectedVersion": 2,`,
    `      "title": "短标题",`,
    `      "description": "一句话：什么时候该读这条",`,
    `      "body": "详细内容、步骤、证据",`,
    `      "status": "open",`,
    `      "priority": "high",`,
    `      "tags": ["auth"],`,
    `      "evidence": [{"type": "tool_call", "id": "..."}, {"type": "file", "path": "...", "lines": "10-20"}],`,
    `      "dependsOn": ["src/auth.ts"],`,
    `      "resolution": "optional evidence when status=resolved",`,
    `      "supersedes": "optional memo id"`,
    `    }`,
    `  ],`,
    `  "keepInSummary": ["决定：...", "约束：...", "未决：..."],`,
    `  "canDrop": [{"topic": "已解决的调试过程", "reason": "结论已写入 memo"}]`,
    `}`,
    `</memo_curation>`,
    "",
    "Limits: at most 8 memos, each body at most 1200 Chinese characters (or ~800 English words). keepInSummary at most 20 bullets. canDrop at most 20 items. Use topic unless you are certain of a message id.",
  ].join("\n");
}

export function buildSessionMemoCompactInstructions(
  report: (SessionMemoCurationReport & { completedAt: number; reason?: string }) | undefined,
): string | undefined {
  if (!report) return undefined;
  const lines: string[] = [];
  if (report.keepInSummary.length > 0) {
    lines.push("Must keep in the summary:", ...report.keepInSummary.map((item) => `- ${item}`));
  }
  if (report.canDrop.length > 0) {
    lines.push(
      "May omit from the summary (memo already holds the detail):",
      ...report.canDrop.map((item) => {
        const target = item.topic ?? item.messageID ?? "older discussion";
        return `- ${target}: ${item.reason}`;
      }),
    );
  }
  return lines.length > 0 ? lines.join("\n") : undefined;
}

export function parseSessionMemoCurationReport(text: string): SessionMemoCurationReport {
  const tagged = text.match(/<memo_curation>([\s\S]*?)<\/memo_curation>/i)?.[1];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = tagged ?? fenced ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("Session memo curator returned no JSON object");
  }
  const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
  return SessionMemoCurationReportSchema.parse(normalizeCurationReportPayload(parsed));
}

const EVIDENCE_TYPE_ALIASES: Readonly<Record<string, SessionMemoEvidenceType>> = {
  assistant_message: "message",
  code: "file",
  file_path: "file",
  message_id: "message",
  note: "other",
  text: "other",
  tool: "tool_call",
  tool_result: "tool_call",
  user_message: "user",
  user_text: "user",
};

/**
 * Curator 是辅助模型，常见漂移是 evidence.type 写成 user_message / file_path 等别名。
 * 在 zod 校验前做兼容归一化；未知类型降级为 other，而不是让整次增强压缩失败。
 */
function normalizeCurationReportPayload(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.memos)) return value;
  return {
    ...value,
    memos: value.memos
      .map(normalizeCurationMemo)
      .filter((memo): memo is Record<string, unknown> => memo !== null)
      .slice(0, 8),
    ...(Array.isArray(value.keepInSummary)
      ? {
          keepInSummary: value.keepInSummary
            .map((item) => firstString(item)?.slice(0, 500))
            .filter((item): item is string => Boolean(item))
            .slice(0, 20),
        }
      : {}),
    ...(Array.isArray(value.canDrop)
      ? {
          canDrop: value.canDrop
            .map(normalizeCanDrop)
            .filter((item): item is Record<string, unknown> => item !== null)
            .slice(0, 20),
        }
      : {}),
  };
}

function normalizeCurationMemo(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const title = firstString(value.title)?.slice(0, 200);
  const description = firstString(value.description)?.slice(0, 500);
  if (!title || !description) return null;
  const evidence = Array.isArray(value.evidence)
    ? value.evidence.map(normalizeCurationEvidence).slice(0, 8)
    : [];
  const tags = Array.isArray(value.tags)
    ? value.tags
        .map((tag) => firstString(tag)?.slice(0, 40))
        .filter((tag): tag is string => Boolean(tag))
        .slice(0, 8)
    : [];
  const dependsOn = Array.isArray(value.dependsOn)
    ? value.dependsOn
        .map((item) => firstString(item))
        .filter((item): item is string => Boolean(item))
        .slice(0, 8)
    : [];
  const resolution = firstString(value.resolution)?.slice(0, 1_000);
  return {
    ...value,
    title,
    description,
    body: typeof value.body === "string" ? value.body.slice(0, 8_000) : "",
    status: normalizeEnum(value.status, ["open", "resolved", "superseded", "archived"], "open"),
    priority: normalizeEnum(value.priority, ["high", "medium", "low"], "medium"),
    tags,
    evidence,
    dependsOn,
    ...(resolution ? { resolution } : {}),
  };
}

function normalizeCanDrop(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const reason = firstString(value.reason)?.slice(0, 300);
  if (!reason) return null;
  const topic = firstString(value.topic)?.slice(0, 200);
  const messageID = firstString(value.messageID, value.message_id);
  return {
    reason,
    ...(topic ? { topic } : {}),
    ...(messageID ? { messageID } : {}),
  };
}

function normalizeEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function normalizeCurationEvidence(value: unknown): unknown {
  if (typeof value === "string") {
    return { type: "other", note: value.slice(0, 500) };
  }
  if (!isRecord(value)) return value;
  const rawType = typeof value.type === "string" ? value.type.trim().toLowerCase() : "";
  const type =
    EVIDENCE_TYPE_ALIASES[rawType] ??
    (SESSION_MEMO_EVIDENCE_TYPES.includes(rawType as SessionMemoEvidenceType)
      ? (rawType as SessionMemoEvidenceType)
      : "other");
  const id = firstString(value.id, value.message_id, value.messageId, value.tool_call_id, value.toolCallId);
  const path = firstString(value.path, value.file_path, value.filePath);
  const lines = firstString(value.lines, value.line, value.line_range, value.lineRange);
  const note = firstString(value.note, value.text, value.description);
  return {
    type,
    ...(id ? { id } : {}),
    ...(path ? { path } : {}),
    ...(lines ? { lines } : {}),
    ...(note ? { note: note.slice(0, 500) } : {}),
  };
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function applyCurationReport(
  runtime: AgentRuntimeInternal,
  report: SessionMemoCurationReport,
): Promise<SessionMemoCurationReceipt> {
  const store = runtime.sessionStore;
  if (!store?.readSessionMemos || !store.upsertSessionMemos) {
    throw new Error("Session store does not implement session memo methods");
  }

  const existing = await store.readSessionMemos({
    sessionID: runtime.sessionId,
    statuses: ["open", "resolved"],
    limit: 50,
  });
  const byId = new Map(existing.map((memo) => [memo.id, memo]));
  const byTitle = new Map(existing.map((memo) => [normalizeMemoTitle(memo.title), memo]));

  const inputs: SessionMemoUpsertInput[] = report.memos.map((memo) => {
    const current = memo.id ? byId.get(memo.id) : byTitle.get(normalizeMemoTitle(memo.title));
    const evidence = memo.evidence.map((item) => normalizeEvidence(item));
    return {
      ...(memo.id ? { id: memo.id } : current ? { id: current.id } : {}),
      ...(memo.expectedVersion
        ? { expectedVersion: memo.expectedVersion }
        : current
          ? { expectedVersion: current.version }
          : {}),
      title: memo.title,
      description: memo.description,
      body: memo.body,
      status: memo.status,
      priority: memo.priority,
      tags: memo.tags,
      author: "model",
      evidence,
      dependsOn: memo.dependsOn,
      ...(memo.resolution ? { resolution: memo.resolution } : {}),
      ...(memo.supersedes ? { supersedes: memo.supersedes } : {}),
    };
  });

  const results =
    inputs.length > 0
      ? await store.upsertSessionMemos({ sessionID: runtime.sessionId, memos: inputs })
      : [];

  const created: SessionMemoCurationReceipt["created"] = [];
  const updated: SessionMemoCurationReceipt["updated"] = [];
  const skipped: SessionMemoCurationReceipt["skipped"] = [];

  results.forEach((result, index) => {
    if (!result.memo) {
      skipped.push({
        ...(inputs[index]?.id ? { id: inputs[index]?.id } : {}),
        ...(inputs[index]?.title ? { title: inputs[index]?.title } : {}),
        reason: result.reason ?? "update_rejected",
      });
      return;
    }
    const isNew = inputs[index]?.id === undefined;
    (isNew ? created : updated).push(toSessionMemoSummary(result.memo));
  });

  const summary =
    results.length === 0
      ? "Nothing worth recording."
      : `Created ${created.length} memo(s), updated ${updated.length}, skipped ${skipped.length}.`;

  return {
    created,
    updated,
    skipped,
    keepInSummary: report.keepInSummary,
    canDrop: report.canDrop,
    summary,
  };
}

function normalizeEvidence(item: {
  type: SessionMemoEvidence["type"];
  id?: string;
  path?: string;
  lines?: string;
  note?: string;
}): SessionMemoEvidence {
  return {
    type: item.type,
    ...(item.id ? { id: item.id } : {}),
    ...(item.path ? { path: item.path } : {}),
    ...(item.lines ? { lines: item.lines } : {}),
    ...(item.note ? { note: item.note } : {}),
  };
}

function normalizeMemoTitle(title: string): string {
  return title.trim().toLowerCase().replaceAll(/\s+/g, " ");
}