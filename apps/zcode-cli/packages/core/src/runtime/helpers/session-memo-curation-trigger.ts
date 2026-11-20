import type { Model, TraceContext } from "@zcode/contracts";
import type { RuntimeMessageEntry } from "../../agent/message-history.js";
import type { AgentRuntimeInternal } from "../internal.js";
import { detectMemoPressure } from "./memo-pressure.js";

/** Input + output headroom the curator needs before we start it automatically. */
const MIN_CURATION_HEADROOM_TOKENS = 12_000;

/**
 * Run the curator once per context window when the context first enters the
 * "curation" band. Intentionally before microcompact: old tool results may hold
 * the only evidence a memo should preserve.
 */
export async function maybeAutoCurateSessionMemos(
  runtime: AgentRuntimeInternal,
  input: {
    model: Model;
    entries: readonly RuntimeMessageEntry[];
    traceContext?: TraceContext;
    abortSignal?: AbortSignal;
  },
): Promise<void> {
  if (!runtime.sessionMemoPort || runtime.memoCurationBand) return;

  const pressure = detectMemoPressure({
    runtime,
    model: input.model,
    entries: input.entries,
  });
  if (!pressure || pressure.band !== "curation") return;

  runtime.memoCurationBand = "curation";
  if (pressure.thresholdTokens - pressure.usedTokens < MIN_CURATION_HEADROOM_TOKENS) {
    return;
  }

  try {
    await runtime.sessionMemoPort.curate({
      reason: "Context is filling; record durable decisions and evidence before compaction.",
      ...(input.abortSignal ? { abortSignal: input.abortSignal } : {}),
      ...(input.traceContext ? { traceContext: input.traceContext } : {}),
    });
  } catch (error) {
    // Curation is an optimization; the turn and later compaction must continue.
    runtime.logger?.warn("Session memo curation failed", {
      event: "session_memo.curation_failed",
      module: "core.runtime",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}