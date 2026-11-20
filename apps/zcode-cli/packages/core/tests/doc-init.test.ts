import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createFileSystemError,
  type FileSystemPort,
  type FileSystemStatResult,
} from "@zcode/contracts";
import type { ToolExecutionContext } from "../src/tool/types.js";
import { docInitHandler } from "../src/tool/handlers/doc-init.js";
import { registerBuiltInTools } from "../src/tool/handlers/index.js";
import { createToolRegistry } from "../src/tool/registry.js";
import {
  initializeDocs,
  maybeBuildSystemPresetDocsReminder,
  resolveDocRoot,
} from "../src/runtime/helpers/doc-system.js";
import { DOC_TEMPLATES } from "../src/runtime/helpers/doc-templates.js";
import type { AgentRuntimeInternal } from "../src/runtime/internal.js";

const workspaceRoot = resolve("/work/project");

function createMemoryFileSystem(initialFiles: Record<string, string> = {}) {
  const files = new Map(Object.entries(initialFiles));
  const directories = new Set<string>();
  const writes: string[] = [];

  const port = {
    async stat(request: { path: string }): Promise<FileSystemStatResult> {
      const content = files.get(request.path);
      if (content !== undefined) {
        return {
          path: request.path,
          kind: "file",
          sizeBytes: Buffer.byteLength(content, "utf8"),
          revision: { id: `rev-${request.path}` },
        };
      }
      if (directories.has(request.path)) {
        return { path: request.path, kind: "directory", sizeBytes: 0 };
      }
      throw createFileSystemError({
        code: "not_found",
        path: request.path,
        message: `missing: ${request.path}`,
      });
    },
    async createDirectory(request: { path: string }) {
      directories.add(request.path);
      return { path: request.path };
    },
    async writeTextFile(request: { path: string; content: string }) {
      writes.push(request.path);
      files.set(request.path, request.content);
      return {
        path: request.path,
        bytesWritten: Buffer.byteLength(request.content, "utf8"),
        revision: { id: `rev-${request.path}` },
      };
    },
  };

  return { files, directories, writes, port: port as unknown as FileSystemPort };
}

function toolContext(port: FileSystemPort): ToolExecutionContext {
  return {
    abortSignal: new AbortController().signal,
    sessionId: "sess_doc_init" as never,
    toolCallId: "tool_doc_init",
    traceId: "trace_doc_init" as never,
    workingDirectory: workspaceRoot,
    workspaceRoot,
    fileSystemPort: port,
  };
}

describe("DocInit path containment", () => {
  it("accepts the workspace root and workspace-relative paths", () => {
    expect(resolveDocRoot({ workspaceRoot })).toBe(workspaceRoot);
    expect(resolveDocRoot({ workspaceRoot, inputPath: "packages/core" })).toBe(
      join(workspaceRoot, "packages", "core"),
    );
  });

  it("rejects relative and absolute paths that escape the workspace", () => {
    for (const inputPath of ["../outside", "../../etc", resolve("/tmp/outside")]) {
      expect(() => resolveDocRoot({ workspaceRoot, inputPath })).toThrow(
        /must stay inside the session workspace/,
      );
    }
  });
});

describe("DocInit skeleton", () => {
  it("creates directories, templates, index and registry without overwriting user files", async () => {
    const existingIndex = "# My hand-written index\n";
    const fs = createMemoryFileSystem({ [join(workspaceRoot, "docs/index.md")]: existingIndex });

    const first = await initializeDocs({ fileSystemPort: fs.port, root: workspaceRoot });

    expect(first.created).toEqual(
      expect.arrayContaining([
        "docs",
        "docs/changelog",
        "docs/bugs",
        "docs/decisions",
        "docs/incidents",
        "docs/templates",
        "docs/registry.md",
        ...Object.keys(DOC_TEMPLATES).map((name) => join("docs/templates", name)),
      ]),
    );
    expect(first.skipped).toContain("docs/index.md");
    expect(fs.files.get(join(workspaceRoot, "docs/index.md"))).toBe(existingIndex);
    expect(fs.files.has(join(workspaceRoot, "README.md"))).toBe(false);
    expect(fs.files.has(join(workspaceRoot, "AGENTS.md"))).toBe(false);

    const second = await initializeDocs({ fileSystemPort: fs.port, root: workspaceRoot });
    expect(second.created).toEqual([]);
    expect(second.skipped).toEqual(
      expect.arrayContaining(["docs", "docs/index.md", "docs/registry.md", "docs/templates"]),
    );
    expect(fs.files.get(join(workspaceRoot, "docs/index.md"))).toBe(existingIndex);
  });

  it("writes the six standard templates from the shared template table", async () => {
    const fs = createMemoryFileSystem();
    await initializeDocs({ fileSystemPort: fs.port, root: workspaceRoot });

    expect(Object.keys(DOC_TEMPLATES)).toHaveLength(6);
    for (const [name, content] of Object.entries(DOC_TEMPLATES)) {
      expect(fs.files.get(join(workspaceRoot, "docs/templates", name))).toBe(content);
    }
  });

  it("rejects an escaping tool argument before touching the filesystem", async () => {
    const fs = createMemoryFileSystem();

    await expect(
      docInitHandler({ path: "../outside" }, toolContext(fs.port)),
    ).rejects.toThrow(/must stay inside the session workspace/);
    expect(fs.writes).toEqual([]);
  });

  it("initializes a workspace-relative project root through the tool handler", async () => {
    const fs = createMemoryFileSystem();
    const output = await docInitHandler({ path: "packages/core" }, toolContext(fs.port));

    expect(output.created).toContain("docs");
    expect(fs.files.has(join(workspaceRoot, "packages/core/docs/registry.md"))).toBe(true);
  });
});

describe("DocInit registration", () => {
  it("is absent for normal sessions and present only with includeSystemPresetDocs", () => {
    const normal = createToolRegistry();
    registerBuiltInTools(normal, {});
    expect(normal.has("DocInit")).toBe(false);

    const preset = createToolRegistry();
    registerBuiltInTools(preset, { includeSystemPresetDocs: true });
    expect(preset.has("DocInit")).toBe(true);
  });
});

function docsRuntime(
  fs: ReturnType<typeof createMemoryFileSystem>,
  overrides: { personaId?: string; taskType?: string } = {},
): AgentRuntimeInternal {
  return {
    config: {
      personaId: overrides.personaId ?? "luna-ponytail",
      taskType: overrides.taskType ?? "interactive",
    },
    workspaceRoot,
    fileSystemPort: fs.port,
    docBootstrapAttempted: false,
  } as unknown as AgentRuntimeInternal;
}

describe("system preset docs bootstrap", () => {
  it("creates the skeleton once and returns a reminder for the model", async () => {
    const fs = createMemoryFileSystem();
    const runtime = docsRuntime(fs);

    const reminder = await maybeBuildSystemPresetDocsReminder(
      runtime,
      undefined as never,
    );
    expect(reminder?.kind).toBe("attachment");
    expect(reminder?.content).toContain("documentation skeleton was initialized");
    expect(reminder?.content).toContain("Generate README.md and AGENTS.md");
    expect(fs.files.has(join(workspaceRoot, "docs/index.md"))).toBe(true);
    expect(fs.files.has(join(workspaceRoot, "README.md"))).toBe(false);

    expect(await maybeBuildSystemPresetDocsReminder(runtime, undefined as never)).toBeNull();
  });

  it("does not run for normal personas or subagent sessions", async () => {
    const normalFs = createMemoryFileSystem();
    expect(
      await maybeBuildSystemPresetDocsReminder(
        docsRuntime(normalFs, { personaId: "reviewer" }),
        undefined as never,
      ),
    ).toBeNull();
    expect(normalFs.writes).toEqual([]);

    const childFs = createMemoryFileSystem();
    expect(
      await maybeBuildSystemPresetDocsReminder(
        docsRuntime(childFs, { taskType: "subagent_child" }),
        undefined as never,
      ),
    ).toBeNull();
    expect(childFs.writes).toEqual([]);
  });

  it("does not rewrite an existing docs index", async () => {
    const indexPath = join(workspaceRoot, "docs/index.md");
    const fs = createMemoryFileSystem({ [indexPath]: "# existing\n" });
    const runtime = docsRuntime(fs);

    expect(await maybeBuildSystemPresetDocsReminder(runtime, undefined as never)).toBeNull();
    expect(fs.files.get(indexPath)).toBe("# existing\n");
  });
});