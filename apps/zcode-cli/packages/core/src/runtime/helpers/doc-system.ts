import { isAbsolute, join, normalize, relative, resolve } from "node:path";
import {
  CoreErrorType,
  createCoreError,
  isFileSystemPortError,
  type DocInitOutput,
  type FileSystemPort,
  type TraceContext,
} from "@zcode/contracts";
import type { AgentRuntimeInternal } from "../internal.js";
import { systemReminderAttachmentEntry, type RuntimeMessageEntry } from "../../agent/message-history.js";
import { isSystemPresetPersonaId } from "@zcode/shared";
import { DOCS_INDEX_TEMPLATE, DOCS_REGISTRY_TEMPLATE, DOC_TEMPLATES } from "./doc-templates.js";

const DOC_DIRECTORIES = [
  "docs",
  "docs/changelog",
  "docs/bugs",
  "docs/decisions",
  "docs/incidents",
  "docs/templates",
] as const;

export function isSystemPresetDocsEnabled(runtime: AgentRuntimeInternal): boolean {
  return (
    isSystemPresetPersonaId(runtime.config.personaId) &&
    runtime.config.taskType !== "subagent_child" &&
    runtime.config.taskType !== "workflow_child" &&
    runtime.config.taskType !== "nested_workflow_child" &&
    runtime.config.taskType !== "member_child"
  );
}

export function resolveDocRoot(input: {
  workspaceRoot: string;
  inputPath?: string;
}): string {
  const workspaceRoot = normalize(input.workspaceRoot);
  const candidate = input.inputPath
    ? isAbsolute(input.inputPath)
      ? normalize(input.inputPath)
      : resolve(workspaceRoot, input.inputPath)
    : workspaceRoot;
  const rel = relative(workspaceRoot, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw createCoreError(
      CoreErrorType.ToolExecutionFailed,
      "DocInit path must stay inside the session workspace",
      {
        context: { workspaceRoot, requestedPath: input.inputPath ?? "" },
        recoverable: true,
      },
    );
  }
  return candidate;
}

export async function initializeDocs(input: {
  fileSystemPort: FileSystemPort;
  root: string;
  traceContext?: TraceContext;
  abortSignal?: AbortSignal;
}): Promise<DocInitOutput> {
  const created: string[] = [];
  const skipped: string[] = [];
  const port = input.fileSystemPort;
  const options = { signal: input.abortSignal };

  for (const relativeDir of DOC_DIRECTORIES) {
    const path = join(input.root, relativeDir);
    const exists = await pathExists(port, path, input.traceContext);
    if (exists) {
      skipped.push(relativeDir);
      continue;
    }
    await port.createDirectory(
      { path, ...(input.traceContext ? { trace: input.traceContext } : {}) },
      options,
    );
    created.push(relativeDir);
  }

  for (const [name, content] of Object.entries(DOC_TEMPLATES)) {
    const relativePath = join("docs/templates", name);
    await writeIfAbsent(port, input.root, relativePath, content, input.traceContext, options, created, skipped);
  }

  await writeIfAbsent(
    port,
    input.root,
    "docs/index.md",
    DOCS_INDEX_TEMPLATE,
    input.traceContext,
    options,
    created,
    skipped,
  );
  await writeIfAbsent(
    port,
    input.root,
    "docs/registry.md",
    DOCS_REGISTRY_TEMPLATE,
    input.traceContext,
    options,
    created,
    skipped,
  );

  return {
    text:
      created.length > 0
        ? `DocInit: created ${created.length} item(s) under ${input.root}; existing files were left untouched.`
        : `DocInit: docs skeleton already exists under ${input.root}; nothing changed.`,
    created,
    skipped,
  };
}

/**
 * First-turn bootstrap for the Luna Code Luna system preset. Creates only the
 * structural docs skeleton (directories, templates, index/registry) through the
 * host file-system port; README/AGENTS are intentionally left to the model.
 */
export async function maybeBuildSystemPresetDocsReminder(
  runtime: AgentRuntimeInternal,
  traceContext: TraceContext,
  abortSignal?: AbortSignal,
): Promise<RuntimeMessageEntry | null> {
  if (!isSystemPresetDocsEnabled(runtime)) return null;
  if (runtime.docBootstrapAttempted) return null;

  const port = runtime.fileSystemPort;
  if (!port) return null;

  // 只有在真正尝试过之后才落标记：没有文件端口的宿主下一轮仍有机会补上骨架。
  runtime.docBootstrapAttempted = true;

  const indexPath = join(runtime.workspaceRoot, "docs", "index.md");
  try {
    if (await pathExists(port, indexPath, traceContext)) return null;
    await initializeDocs({
      fileSystemPort: port,
      root: runtime.workspaceRoot,
      traceContext,
      ...(abortSignal ? { abortSignal } : {}),
    });
  } catch (error) {
    runtime.logger?.warn("System preset docs bootstrap failed", {
      error: error instanceof Error ? error.message : String(error),
      event: "system_preset.docs_bootstrap_failed",
      module: "core.runtime",
      workspaceRoot: runtime.workspaceRoot,
    });
    return null;
  }

  return systemReminderAttachmentEntry(
    "system_preset_docs",
    [
      `The documentation skeleton was initialized under ${join(runtime.workspaceRoot, "docs")}.`,
      "Generate README.md and AGENTS.md from the real codebase, and fill docs/index.md plus docs/registry.md with real navigation and semantics.",
      "Use docs/templates/ for record templates. Do not invent facts; write \"unknown\" when the codebase does not establish something. Do not overwrite existing user documents.",
      "Project docs are long-term repo memory; session memos are the short-term session layer. Put durable facts in docs and leave a pointer in the memo, not a full copy.",
    ].join(" "),
  );
}

async function pathExists(
  port: FileSystemPort,
  path: string,
  traceContext?: TraceContext,
): Promise<boolean> {
  try {
    const stat = await port.stat({
      path,
      ...(traceContext ? { trace: traceContext } : {}),
    });
    return stat.kind !== "missing";
  } catch (error) {
    if (isFileSystemPortError(error) && error.code === "not_found") return false;
    throw error;
  }
}

async function writeIfAbsent(
  port: FileSystemPort,
  root: string,
  relativePath: string,
  content: string,
  traceContext: TraceContext | undefined,
  options: { signal?: AbortSignal },
  created: string[],
  skipped: string[],
): Promise<void> {
  const path = join(root, relativePath);
  if (await pathExists(port, path, traceContext)) {
    skipped.push(relativePath);
    return;
  }
  await port.writeTextFile(
    {
      path,
      content,
      createParents: true,
      atomic: true,
      ...(traceContext ? { trace: traceContext } : {}),
    },
    options,
  );
  created.push(relativePath);
}