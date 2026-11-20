import { describe, expect, it, vi } from "vitest";
import { createSessionId, type SessionMemo } from "@zcode/contracts";
import {
  memoCurateHandler,
  memoListHandler,
  memoMarkHandler,
  memoReadHandler,
  memoSearchHandler,
} from "../src/tool/handlers/memo.js";
import type { ToolExecutionContext } from "../src/tool/types.js";

function memoFixture(overrides: Partial<SessionMemo> = {}): SessionMemo {
  return {
    id: "m1",
    title: "auth retry root cause",
    description: "read before touching auth retry",
    body: "401 because the token cache expired",
    status: "open",
    priority: "high",
    tags: ["auth"],
    author: "model",
    evidence: [],
    dependsOn: [],
    version: 1,
    time: { created: 1, updated: 2 },
    readCount: 0,
    ...overrides,
  };
}

function contextWith(store: Record<string, unknown>): ToolExecutionContext {
  return {
    abortSignal: new AbortController().signal,
    sessionId: createSessionId("memo-tools"),
    sessionStore: store,
    toolCallId: "tool_call_1",
  } as unknown as ToolExecutionContext;
}

describe("session memo tool handlers", () => {
  it("returns summaries from search without bodies", async () => {
    const memo = memoFixture();
    const store = {
      searchSessionMemos: vi.fn(async () => [memo]),
    };
    const result = await memoSearchHandler({ query: "auth" }, contextWith(store));
    expect(result).toEqual({
      memos: [
        {
          id: "m1",
          title: memo.title,
          description: memo.description,
          status: "open",
          priority: "high",
          tags: ["auth"],
          updatedAt: 2,
          readCount: 0,
        },
      ],
      total: 1,
    });
  });

  it("reads a memo and records the read best-effort", async () => {
    const memo = memoFixture();
    const recordSessionMemoRead = vi.fn(async () => {});
    const store = {
      readSessionMemo: vi.fn(async () => memo),
      recordSessionMemoRead,
    };
    const result = await memoReadHandler({ id: "m1" }, contextWith(store));
    expect(result).toMatchObject({ memo: { id: "m1", body: memo.body } });
    expect(recordSessionMemoRead).toHaveBeenCalledWith({
      sessionID: expect.anything(),
      id: "m1",
    });
  });

  it("does not resurrect user-deleted memos", async () => {
    const store = {
      readSessionMemo: vi.fn(async () => memoFixture({ status: "deleted" })),
      recordSessionMemoRead: vi.fn(async () => {}),
    };
    const result = await memoReadHandler({ id: "m1" }, contextWith(store));
    expect(result).toMatchObject({ memo: null });
    expect("note" in result ? result.note : "").toMatch(/deleted by the user/i);
  });

  it("lists memos and marks lifecycle status", async () => {
    const memo = memoFixture();
    const markSessionMemo = vi.fn(async () => ({
      memo: { ...memo, status: "resolved" as const, resolution: "tests pass" },
    }));
    const store = {
      readSessionMemos: vi.fn(async () => [memo]),
      markSessionMemo,
    };

    const listed = await memoListHandler({}, contextWith(store));
    expect("memos" in listed ? listed.memos.length : 0).toBe(1);

    const marked = await memoMarkHandler(
      { id: "m1", status: "resolved", resolution: "tests pass", expectedVersion: 1 },
      contextWith(store),
    );
    expect(marked).toMatchObject({ memo: { status: "resolved" } });
    expect(markSessionMemo).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: "model",
        expectedVersion: 1,
        id: "m1",
        status: "resolved",
      }),
    );
  });

  it("delegates curation to the memo port and returns a compact receipt", async () => {
    const curate = vi.fn(async () => ({
      created: [],
      updated: [],
      skipped: [],
      keepInSummary: ["keep"],
      canDrop: [],
      summary: "Nothing worth recording.",
    }));
    const context = {
      ...contextWith({}),
      sessionMemoPort: { curate },
    } as unknown as ToolExecutionContext;

    const result = await memoCurateHandler({ reason: "user asked" }, context);
    expect(result).toEqual({
      created: [],
      updated: [],
      skipped: [],
      summary: "Nothing worth recording.",
    });
    expect(curate).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "user asked" }),
    );
  });
});