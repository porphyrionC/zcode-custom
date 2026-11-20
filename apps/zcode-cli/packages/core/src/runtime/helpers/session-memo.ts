import type { AgentRuntimeInternal } from "../internal.js";

/** Task types that represent a user-facing main conversation. */
const SESSION_MEMO_TASK_TYPES: ReadonlySet<string> = new Set([
  "interactive",
  "fork",
  "selection_side_chat",
  "workflow_parent",
]);

export const SESSION_MEMO_DEFAULTS = {
  curationStartReserveTokens: 24_000,
  hardWarnReserveTokens: 4_000,
  maxIndexEntries: 20,
} as const;

export function isSessionMemoEnabled(runtime: AgentRuntimeInternal): boolean {
  if (runtime.config.sessionMemo?.enabled === false) return false;
  if (!SESSION_MEMO_TASK_TYPES.has(runtime.config.taskType ?? "interactive")) return false;
  // Capability follows the store: hosts without memo methods must not advertise the tools.
  return Boolean(
    runtime.sessionStore?.readSessionMemos && runtime.sessionStore?.upsertSessionMemos,
  );
}