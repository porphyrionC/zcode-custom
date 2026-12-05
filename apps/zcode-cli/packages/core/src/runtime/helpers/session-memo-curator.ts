import {
  SessionMemoCurationReportSchema,
  ModelApiOperation,
  toSessionMemoSummary,
  type SessionMemo,
  type SessionMemoCurationReceipt,
  type SessionMemoCurationReport,
  type SessionMemoEvidence,
  type SessionMemoPort,
  type SessionMemoUpsertInput,
  type TraceContext,
} from "@zcode/contracts";
import type { RuntimeMessageEntry } from "../../agent/message-history.js";
import type { AgentRuntimeInternal } from "../internal.js";
import { createRuntimeModel } from "../methods/runtime-model.js";
import { createRefreshRuntimeHeadersBeforeModelAttempt } from "../methods/model-runtime-headers.js";
import { prepareRuntimeProviderRequest } from "./runtime-provider-request-messages.js";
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
  const providerEntries = trimHistoryBeforeUnresolvedToolCall(
    runtime.messageHistory.borrowReadOnlyRuntimeEntries(),
  );
  const model = createRuntimeModel(runtime, {
    selection: runtime.getSessionModelSelection(),
  });
  const prompt = buildSessionMemoCurationPrompt({
    existing,
    reason: input.reason,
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

  const report = parseSessionMemoCurationReport(result.text);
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

export function buildSessionMemoCurationPrompt(input: {
  existing: readonly SessionMemo[];
  reason?: string;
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
    input.reason ? `Reason to curate now: ${input.reason}` : "Reason to curate now: scheduled memo maintenance.",
    "",
    "Return ONLY one JSON object inside <memo_curation> tags. Field notes: id is optional and only for updating an existing memo; expectedVersion is the v number shown in the existing index; status is open | resolved | superseded | archived; priority is high | medium | low; resolution is required when status is resolved; supersedes is a memo id. Use this shape:",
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
  return SessionMemoCurationReportSchema.parse(parsed);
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