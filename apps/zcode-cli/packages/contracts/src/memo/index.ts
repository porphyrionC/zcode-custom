// ============================================================
// Session Memo - session-scoped notes that survive compaction
// ============================================================
// A memo is a small, user-visible working note. It is not project memory:
// it dies with the session and is never shared across sessions.

import { z } from "zod";
import type { Model } from "../model/index.js";
import type { TraceContext } from "../tracing/tracer.js";

export const SESSION_MEMO_STATUSES = [
  "open",
  "resolved",
  "superseded",
  "archived",
  "deleted",
] as const;
export type SessionMemoStatus = (typeof SESSION_MEMO_STATUSES)[number];
export const SessionMemoStatusSchema = z.enum(SESSION_MEMO_STATUSES);

export const SESSION_MEMO_PRIORITIES = ["high", "medium", "low"] as const;
export type SessionMemoPriority = (typeof SESSION_MEMO_PRIORITIES)[number];
export const SessionMemoPrioritySchema = z.enum(SESSION_MEMO_PRIORITIES);

export const SESSION_MEMO_AUTHORS = ["model", "user"] as const;
export type SessionMemoAuthor = (typeof SESSION_MEMO_AUTHORS)[number];
export const SessionMemoAuthorSchema = z.enum(SESSION_MEMO_AUTHORS);

export const SESSION_MEMO_EVIDENCE_TYPES = [
  "tool_call",
  "file",
  "message",
  "user",
  "other",
] as const;
export type SessionMemoEvidenceType = (typeof SESSION_MEMO_EVIDENCE_TYPES)[number];

export const SessionMemoEvidenceSchema = z
  .object({
    type: z.enum(SESSION_MEMO_EVIDENCE_TYPES),
    id: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
    lines: z.string().min(1).optional(),
    note: z.string().min(1).max(500).optional(),
  })
  .strict();
export type SessionMemoEvidence = z.infer<typeof SessionMemoEvidenceSchema>;

/** Provider-visible memo row. `sessionID` stays in storage and is not part of the model view. */
export interface SessionMemo {
  id: string;
  title: string;
  description: string;
  body: string;
  status: SessionMemoStatus;
  priority: SessionMemoPriority;
  tags: string[];
  author: SessionMemoAuthor;
  sourceMessageID?: string;
  evidence: SessionMemoEvidence[];
  dependsOn: string[];
  resolution?: string;
  supersedes?: string;
  version: number;
  time: {
    created: number;
    updated: number;
    lastRead?: number;
  };
  readCount: number;
}

export const SessionMemoSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    body: z.string(),
    status: SessionMemoStatusSchema,
    priority: SessionMemoPrioritySchema,
    tags: z.array(z.string()),
    author: SessionMemoAuthorSchema,
    sourceMessageID: z.string().optional(),
    evidence: z.array(SessionMemoEvidenceSchema),
    dependsOn: z.array(z.string()),
    resolution: z.string().optional(),
    supersedes: z.string().optional(),
    version: z.number().int().positive(),
    time: z
      .object({
        created: z.number().int().nonnegative(),
        updated: z.number().int().nonnegative(),
        lastRead: z.number().int().nonnegative().optional(),
      })
      .strict(),
    readCount: z.number().int().nonnegative(),
  })
  .strict();

/** Small shape used in index / search results; body is fetched only by MemoRead. */
export interface SessionMemoSummary {
  id: string;
  title: string;
  description: string;
  status: SessionMemoStatus;
  priority: SessionMemoPriority;
  tags: string[];
  updatedAt: number;
  readCount: number;
}

export const SessionMemoSummarySchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    status: SessionMemoStatusSchema,
    priority: SessionMemoPrioritySchema,
    tags: z.array(z.string()),
    updatedAt: z.number().int().nonnegative(),
    readCount: z.number().int().nonnegative(),
  })
  .strict();

export interface SessionMemoUpsertInput {
  /** Existing memo id. Omit to create a new one. */
  id?: string;
  /** Optimistic lock: reject the update when the stored version differs. */
  expectedVersion?: number;
  title: string;
  description: string;
  body?: string;
  status?: SessionMemoStatus;
  priority?: SessionMemoPriority;
  tags?: string[];
  author?: SessionMemoAuthor;
  sourceMessageID?: string;
  evidence?: SessionMemoEvidence[];
  dependsOn?: string[];
  resolution?: string;
  supersedes?: string;
}

export interface SessionMemoUpsertResult {
  memo: SessionMemo | null;
  conflict?: boolean;
  reason?: string;
}

export interface SessionMemoMarkInput {
  sessionID: string;
  id: string;
  status: Exclude<SessionMemoStatus, "deleted">;
  resolution?: string;
  expectedVersion?: number;
  actor: SessionMemoAuthor;
}

export interface SessionMemoMarkResult {
  memo: SessionMemo | null;
  conflict?: boolean;
  reason?: string;
}

// ============================================================
// Curator output
// ============================================================

/** One memo proposed by the curator. Unknown provider extras are stripped, not rejected. */
export const SessionMemoCurationMemoSchema = z.object({
  id: z.string().min(1).optional(),
  expectedVersion: z.number().int().positive().optional(),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(500),
  body: z.string().max(8000).default(""),
  status: SessionMemoStatusSchema.default("open"),
  priority: SessionMemoPrioritySchema.default("medium"),
  tags: z.array(z.string().min(1).max(40)).max(8).default([]),
  evidence: z.array(SessionMemoEvidenceSchema).max(8).default([]),
  dependsOn: z.array(z.string().min(1)).max(8).default([]),
  resolution: z.string().min(1).max(1000).optional(),
  supersedes: z.string().min(1).optional(),
});
export type SessionMemoCurationMemo = z.infer<typeof SessionMemoCurationMemoSchema>;

export const SessionMemoCanDropSchema = z.object({
  messageID: z.string().min(1).optional(),
  topic: z.string().min(1).max(200).optional(),
  reason: z.string().min(1).max(300),
});
export type SessionMemoCanDrop = z.infer<typeof SessionMemoCanDropSchema>;

export const SessionMemoCurationReportSchema = z.object({
  memos: z.array(SessionMemoCurationMemoSchema).max(8).default([]),
  keepInSummary: z.array(z.string().min(1).max(500)).max(20).default([]),
  canDrop: z.array(SessionMemoCanDropSchema).max(20).default([]),
});
export type SessionMemoCurationReport = z.infer<typeof SessionMemoCurationReportSchema>;

export interface SessionMemoCurationReceipt {
  created: SessionMemoSummary[];
  updated: SessionMemoSummary[];
  skipped: Array<{ id?: string; title?: string; reason: string }>;
  keepInSummary: string[];
  canDrop: SessionMemoCanDrop[];
  summary: string;
}

export type SessionMemoCurationFocus = "enhanced_compact";

export interface SessionMemoCurationInput {
  reason?: string;
  /** 增强压缩要求 curator 优先保留当前任务状态与下一步。 */
  focus?: SessionMemoCurationFocus;
  /** 与本次 compact 使用同一模型，避免上下文窗口/摘要风格分叉。 */
  model?: Model;
  /** curator 输入的历史 token 上限；超出时保留最早用户输入与最近上下文。 */
  maxInputTokens?: number;
  abortSignal?: AbortSignal;
  traceContext?: TraceContext;
}

/** Narrow port used by the model-facing MemoCurate tool. */
export interface SessionMemoPort {
  curate(input: SessionMemoCurationInput): Promise<SessionMemoCurationReceipt>;
}

/** Format a memo as the one-line index entry exposed after compaction. */
export function formatSessionMemoIndexLine(
  memo: Pick<SessionMemo, "id" | "title" | "description" | "status" | "priority">,
): string {
  const descriptor = memo.description.trim() || memo.title.trim();
  return `[${memo.id}] ${memo.title} — ${descriptor} (${memo.status}, ${memo.priority})`;
}

export function toSessionMemoSummary(memo: SessionMemo): SessionMemoSummary {
  return {
    id: memo.id,
    title: memo.title,
    description: memo.description,
    status: memo.status,
    priority: memo.priority,
    tags: memo.tags,
    updatedAt: memo.time.updated,
    readCount: memo.readCount,
  };
}