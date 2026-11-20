// ============================================================
// DocInit Tool Handler - documentation skeleton initialization
// ============================================================

import {
  DOC_INIT_TOOL_NAME,
  DocInitInputJsonSchema,
  DocInitInputSchema,
  DocInitOutputJsonSchema,
  DocInitOutputSchema,
  CoreErrorType,
  createCoreError,
  type DocInitInput,
  type DocInitOutput,
} from "@zcode/contracts";
import type { ToolEntry, ToolHandler } from "../types.js";
import { initializeDocs, resolveDocRoot } from "../../runtime/helpers/doc-system.js";

const MAX_DOC_INIT_BYTES = 20000;

export const docInitHandler: ToolHandler = async (input, context) => {
  const { path } = DocInitInputSchema.parse(input) as DocInitInput;
  const fileSystemPort = context.fileSystemPort;
  if (!fileSystemPort) {
    throw createCoreError(
      CoreErrorType.ConfigurationError,
      "FileSystemPort is not configured for DocInit",
      {
        context: { toolCallId: context.toolCallId, toolName: DOC_INIT_TOOL_NAME },
        recoverable: false,
      },
    );
  }

  const root = resolveDocRoot({
    workspaceRoot: context.workspaceRoot,
    ...(path ? { inputPath: path } : {}),
  });
  return (await initializeDocs({
    fileSystemPort,
    root,
    ...(context.traceContext ? { traceContext: context.traceContext } : {}),
    abortSignal: context.abortSignal,
  })) satisfies DocInitOutput;
};

export const docInitToolEntry: ToolEntry = {
  capability: "Initialize the project documentation skeleton without touching user documents",
  metadata: {
    shouldDefer: false,
    name: DOC_INIT_TOOL_NAME,
    searchHint: "create docs directories and standard templates",
    description: `Initialize this project's documentation skeleton: create docs/, docs/changelog, docs/bugs, docs/decisions, docs/incidents, docs/templates, copy the six standard templates, and seed docs/index.md plus docs/registry.md. Existing files are never overwritten. README.md and AGENTS.md are intentionally left for you to generate from the real codebase. Paths outside the session workspace are rejected.`,
    readOnly: false,
    destructive: false,
    concurrentSafe: false,
    timeoutMs: 30000,
    maxOutputBytes: MAX_DOC_INIT_BYTES,
    sideEffectScope: "workspace",
    riskLevel: "low",
    needsApproval: false,
  },
  handler: docInitHandler,
  inputSchema: DocInitInputJsonSchema,
  outputSchema: DocInitOutputJsonSchema,
  runtimeInputSchema: DocInitInputSchema,
  runtimeOutputSchema: DocInitOutputSchema,
  permission: {
    permission: "doc.write",
    reason: "DocInit creates the project documentation skeleton inside the workspace",
    riskLevel: "low",
    sideEffectScope: "workspace",
    needsApproval: false,
    patternSources: ["toolName"],
    alwaysAllowPatternSources: ["toolName"],
    denyPriority: "beforeAsk",
  },
  resultBudget: {
    maxInlineBytes: MAX_DOC_INIT_BYTES,
    maxModelBytes: MAX_DOC_INIT_BYTES,
    strategy: "truncate",
    preview: { maxBytes: MAX_DOC_INIT_BYTES, direction: "head" },
  },
  timeout: { defaultMs: 30000, maxMs: 30000, allowCallOverride: false },
  cancellation: {
    supported: true,
    cleanup: "none",
    userVisibleMessage: "DocInit was cancelled before the documentation skeleton was written",
  },
  trace: { required: true, propagateToAdapters: false, recordInput: "summary", recordOutput: "summary" },
};