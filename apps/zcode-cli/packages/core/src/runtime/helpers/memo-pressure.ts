import type { Model } from "@zcode/contracts";
import { getAutoCompactThreshold } from "../../compact/policy.js";
import { resolveNormalRequestMaxOutputTokens } from "../methods/model-token-limits.js";
import type { RuntimeMessageEntry } from "../../agent/message-history.js";
import type { AgentRuntimeInternal } from "../internal.js";
import { estimateRuntimeEntryTokens } from "./compact-selection.js";
import { SESSION_MEMO_DEFAULTS } from "./session-memo.js";

export interface MemoPressure {
  band: "curation" | "hard";
  body: string;
}

/**
 * Compute the memo-pressure band from the same threshold the auto-compactor uses.
 * Does not mutate runtime state; the caller decides whether to emit or curate.
 */
export function detectMemoPressure(input: {
  runtime: AgentRuntimeInternal;
  model: Model;
  entries: readonly RuntimeMessageEntry[];
}): (MemoPressure & { usedTokens: number; thresholdTokens: number }) | null {
  const policyConfig = {
    contextWindow: input.model.properties.contextWindow,
    ...input.runtime.config.compact,
    maxOutputTokens: resolveNormalRequestMaxOutputTokens({
      modelMaxOutputTokens: input.model.optionSpecs.maxOutputTokens.max,
    }),
    modelContextBudgetStrategy: input.runtime.config.modelContextBudgetStrategy,
  };
  const thresholdTokens = getAutoCompactThreshold(policyConfig);
  if (thresholdTokens <= 0) return null;

  const useMidConversationSystem =
    input.runtime.config.midConversationSystem?.mode === "force" ||
    input.model.properties.supportsMidConversationSystem;
  const usedTokens = estimateRuntimeEntryTokens(input.entries, { useMidConversationSystem });

  const curationStart =
    thresholdTokens -
    (input.runtime.config.sessionMemo?.curationStartReserveTokens ??
      SESSION_MEMO_DEFAULTS.curationStartReserveTokens);
  const hardWarn =
    thresholdTokens -
    (input.runtime.config.sessionMemo?.hardWarnReserveTokens ??
      SESSION_MEMO_DEFAULTS.hardWarnReserveTokens);

  if (usedTokens < curationStart) return null;
  const band = usedTokens >= hardWarn ? "hard" : "curation";
  return {
    band,
    body: buildMemoPressureBody({
      band,
      usedTokens,
      thresholdTokens,
      contextWindow: input.model.properties.contextWindow,
    }),
    usedTokens,
    thresholdTokens,
  };
}

function buildMemoPressureBody(input: {
  band: "curation" | "hard";
  usedTokens: number;
  thresholdTokens: number;
  contextWindow: number | undefined;
}): string {
  const remaining = Math.max(0, input.thresholdTokens - input.usedTokens);
  const percent =
    input.contextWindow && input.contextWindow > 0
      ? Math.min(99, Math.max(0, Math.round((input.usedTokens / input.contextWindow) * 100)))
      : undefined;
  const usage =
    percent === undefined
      ? `about ${formatTokens(input.usedTokens)} tokens used`
      : `about ${percent}% of the window used`;

  if (input.band === "hard") {
    return [
      `Context is ${usage}; auto-compaction is about ${formatTokens(remaining)} tokens away.`,
      "Call MemoCurate now to record decisions and why, user constraints, failed approaches, environment quirks, and key evidence. Do not record file contents or transient tool output.",
      "Compaction preserves the most recent assistant round and recently read files; older detail will be lost.",
    ].join(" ");
  }

  return [
    `Context is ${usage}; auto-compaction is about ${formatTokens(remaining)} tokens away.`,
    "This is a good moment to record session memos with MemoCurate: decisions and why, user constraints, failed approaches, environment quirks, and evidence that would be expensive to rediscover.",
  ].join(" ");
}

function formatTokens(value: number): string {
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return `${value}`;
}