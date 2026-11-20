// ============================================================
// Session Memo Tools - session-scoped working notes
// ============================================================

import { z } from "zod";
import {
  SessionMemoPrioritySchema,
  SessionMemoSchema,
  SessionMemoStatusSchema,
  SessionMemoSummarySchema,
} from "../memo/index.js";
import { toToolJsonSchema } from "./json-schema.js";

export const MEMO_SEARCH_TOOL_NAME = "MemoSearch";
export const MEMO_READ_TOOL_NAME = "MemoRead";
export const MEMO_LIST_TOOL_NAME = "MemoList";
export const MEMO_MARK_TOOL_NAME = "MemoMark";
export const MEMO_CURATE_TOOL_NAME = "MemoCurate";

export const SESSION_MEMO_TOOL_NAMES = [
  MEMO_SEARCH_TOOL_NAME,
  MEMO_READ_TOOL_NAME,
  MEMO_LIST_TOOL_NAME,
  MEMO_MARK_TOOL_NAME,
  MEMO_CURATE_TOOL_NAME,
] as const;

export const SESSION_MEMO_TOOL_NAME_SET: ReadonlySet<string> = new Set(SESSION_MEMO_TOOL_NAMES);

const MemoStatusFilterSchema = z.array(SessionMemoStatusSchema).min(1).max(5);

export const MemoSearchInputSchema = z
  .object({
    query: z
      .string()
      .min(1)
      .max(200)
      .describe(
        "Keywords to search in memo titles, descriptions, bodies, and tags. Use short, specific terms.",
      ),
    status: MemoStatusFilterSchema.optional().describe(
      "Optional status filter; defaults to active memos (open and resolved).",
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(20)
      .optional()
      .describe("Maximum number of results; defaults to 8."),
  })
  .strict();
export type MemoSearchInput = z.infer<typeof MemoSearchInputSchema>;
export const MemoSearchInputJsonSchema = toToolJsonSchema(MemoSearchInputSchema);

export const MemoSearchOutputSchema = z
  .object({
    memos: z.array(SessionMemoSummarySchema),
    total: z.number().int().nonnegative(),
    note: z.string().optional(),
  })
  .strict();
export type MemoSearchOutput = z.infer<typeof MemoSearchOutputSchema>;
export const MemoSearchOutputJsonSchema = toToolJsonSchema(MemoSearchOutputSchema);

export const MemoReadInputSchema = z
  .object({
    id: z.string().min(1).max(200).describe("Memo id returned by MemoSearch or MemoList."),
  })
  .strict();
export type MemoReadInput = z.infer<typeof MemoReadInputSchema>;
export const MemoReadInputJsonSchema = toToolJsonSchema(MemoReadInputSchema);

export const MemoReadOutputSchema = z
  .object({
    memo: SessionMemoSchema.nullable(),
    note: z.string().optional(),
  })
  .strict();
export type MemoReadOutput = z.infer<typeof MemoReadOutputSchema>;
export const MemoReadOutputJsonSchema = toToolJsonSchema(MemoReadOutputSchema);

export const MemoListInputSchema = z
  .object({
    status: MemoStatusFilterSchema.optional().describe(
      "Optional status filter; defaults to active memos (open and resolved).",
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe("Maximum number of results; defaults to 20."),
  })
  .strict();
export type MemoListInput = z.infer<typeof MemoListInputSchema>;
export const MemoListInputJsonSchema = toToolJsonSchema(MemoListInputSchema);

export const MemoListOutputSchema = MemoSearchOutputSchema;
export type MemoListOutput = z.infer<typeof MemoListOutputSchema>;
export const MemoListOutputJsonSchema = MemoSearchOutputJsonSchema;

export const MemoMarkInputSchema = z
  .object({
    id: z.string().min(1).max(200).describe("Memo id to update."),
    status: z
      .enum(["open", "resolved", "superseded", "archived"])
      .describe("New lifecycle status. Models cannot hard-delete memos."),
    resolution: z
      .string()
      .min(1)
      .max(1000)
      .optional()
      .describe("Required when marking a memo resolved: the evidence that the issue is settled."),
    expectedVersion: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Version from the last MemoRead/MemoSearch; prevents overwriting user edits."),
  })
  .strict();
export type MemoMarkInput = z.infer<typeof MemoMarkInputSchema>;
export const MemoMarkInputJsonSchema = toToolJsonSchema(MemoMarkInputSchema);

export const MemoMarkOutputSchema = z
  .object({
    memo: SessionMemoSchema.nullable(),
    conflict: z.boolean().optional(),
    note: z.string().optional(),
  })
  .strict();
export type MemoMarkOutput = z.infer<typeof MemoMarkOutputSchema>;
export const MemoMarkOutputJsonSchema = toToolJsonSchema(MemoMarkOutputSchema);

export const MemoCurateInputSchema = z
  .object({
    reason: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe(
        "Why curation is needed now, e.g. 'user asked to remember this' or 'record before compaction'.",
      ),
  })
  .strict();
export type MemoCurateInput = z.infer<typeof MemoCurateInputSchema>;
export const MemoCurateInputJsonSchema = toToolJsonSchema(MemoCurateInputSchema);

export const MemoCurateOutputSchema = z
  .object({
    created: z.array(SessionMemoSummarySchema),
    updated: z.array(SessionMemoSummarySchema),
    skipped: z.array(
      z
        .object({
          id: z.string().optional(),
          title: z.string().optional(),
          reason: z.string(),
        })
        .strict(),
    ),
    summary: z.string(),
  })
  .strict();
export type MemoCurateOutput = z.infer<typeof MemoCurateOutputSchema>;
export const MemoCurateOutputJsonSchema = toToolJsonSchema(MemoCurateOutputSchema);

export {
  SessionMemoPrioritySchema,
  SessionMemoStatusSchema,
  SessionMemoSummarySchema,
};