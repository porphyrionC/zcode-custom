import { describe, expect, it } from "vitest";
import type { SessionId, SessionMemo, SessionStorePort } from "@zcode/contracts";
import type { RuntimeMessageEntry } from "../src/agent/message-history.js";
import {
  buildSessionMemoCompactInstructions,
  buildSessionMemoCurationPrompt,
  parseSessionMemoCurationReport,
  trimEntriesForCuration,
  trimHistoryBeforeUnresolvedToolCall,
} from "../src/runtime/helpers/session-memo-curator.js";
import { buildPostCompactMemoIndexReminderEntry } from "../src/runtime/helpers/compact-post-reminders.js";

function memoFixture(overrides: Partial<SessionMemo> = {}): SessionMemo {
  return {
    id: "m3",
    title: "auth retry root cause",
    description: "read before touching auth retry",
    body: "401 because the token cache expired",
    status: "open",
    priority: "high",
    tags: ["auth"],
    author: "model",
    evidence: [{ type: "tool_call", id: "tc_auth" }],
    dependsOn: [],
    version: 2,
    time: { created: 1, updated: 2 },
    readCount: 0,
    ...overrides,
  };
}

describe("session memo curation", () => {
  it("parses tagged, fenced, and raw JSON reports with schema defaults", () => {
    const tagged = parseSessionMemoCurationReport(
      `<memo_curation>{"memos":[{"title":"T","description":"D"}],"keepInSummary":["k"],"canDrop":[]}</memo_curation>`,
    );
    expect(tagged.memos[0]?.status).toBe("open");
    expect(tagged.memos[0]?.priority).toBe("medium");
    expect(tagged.memos[0]?.tags).toEqual([]);

    const fenced = parseSessionMemoCurationReport(
      '```json\n{"memos":[],"keepInSummary":[],"canDrop":[]}\n```',
    );
    expect(fenced.memos).toEqual([]);

    const raw = parseSessionMemoCurationReport(
      '{"memos":[],"keepInSummary":["only"],"canDrop":[]}',
    );
    expect(raw.keepInSummary).toEqual(["only"]);
  });

  it("normalizes common curator evidence type aliases", () => {
    const report = parseSessionMemoCurationReport(
      JSON.stringify({
        memos: [
          {
            title: "T",
            description: "D",
            evidence: [
              { type: "user_message", text: "user said X" },
              { type: "file_path", path: "src/a.ts", line: "10-12" },
              "raw note",
            ],
          },
        ],
      }),
    );
    expect(report.memos[0]?.evidence).toEqual([
      { type: "user", note: "user said X" },
      { type: "file", path: "src/a.ts", lines: "10-12" },
      { type: "other", note: "raw note" },
    ]);
  });

  it("rejects a curator response without a JSON object", () => {
    expect(() => parseSessionMemoCurationReport("Nothing to save.")).toThrow(
      /no JSON object/i,
    );
  });

  it("includes id and version in the existing index so updates can be versioned", () => {
    const prompt = buildSessionMemoCurationPrompt({
      existing: [memoFixture()],
      reason: "test",
    });
    expect(prompt).toContain("[m3] v2");
    expect(prompt).toContain("expectedVersion");
    expect(prompt).toContain("Do not record");
    expect(prompt).toContain("<memo_curation>");
  });

  it("adds enhanced compaction focus to the curator prompt", () => {
    const prompt = buildSessionMemoCurationPrompt({
      existing: [],
      focus: "enhanced_compact",
      reason: "user requested",
    });
    expect(prompt).toContain("Enhanced compaction focus");
    expect(prompt).toContain("next concrete step");
    expect(prompt).toContain("record it");
  });

  it("bounds curator input while keeping the original task and recent context", () => {
    const entries: RuntimeMessageEntry[] = [
      { message: { role: "user", content: "original task" } },
      ...Array.from({ length: 20 }, (_, index) => ({
        message: {
          role: "assistant" as const,
          content: `step ${index} ${"x".repeat(4_000)}`,
        },
      })),
    ];
    const trimmed = trimEntriesForCuration(entries, 2_000);
    expect(trimmed.length).toBeLessThan(entries.length);
    expect(trimmed[0]).toBe(entries[0]);
    expect(trimmed.at(-1)).toBe(entries.at(-1));
  });

  it("marks the post-compact memo index when compaction was enhanced", async () => {
    const store = {
      readSessionMemos: async () => [memoFixture()],
    } as unknown as SessionStorePort;
    const entry = await buildPostCompactMemoIndexReminderEntry(store, "s1" as SessionId, {
      enhanced: true,
    });
    const serialized = JSON.stringify(entry);
    expect(serialized).toContain("Enhanced compaction");
    expect(serialized).toContain("MemoSearch/MemoRead");
  });

  it("turns curation notes into compact instructions", () => {
    const instructions = buildSessionMemoCompactInstructions({
      memos: [],
      keepInSummary: ["约束：不要改 migrations"],
      canDrop: [{ topic: "旧调试过程", reason: "结论已写入 memo" }],
      completedAt: 1,
    });
    expect(instructions).toContain("Must keep in the summary");
    expect(instructions).toContain("不要改 migrations");
    expect(instructions).toContain("旧调试过程");
  });

  it("drops history from the first assistant tool call that has no tool result", () => {
    const entries: RuntimeMessageEntry[] = [
      { message: { role: "user", content: "hello" } },
      {
        message: {
          role: "assistant",
          content: "done",
          toolCalls: [{ id: "call_1", name: "Bash", input: {} }],
        },
      },
      { message: { role: "tool", content: "ok", toolCallId: "call_1", toolName: "Bash" } },
      {
        message: {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_2", name: "MemoCurate", input: {} }],
        },
      },
    ];

    // MemoCurate 正在执行，call_2 还没有 tool_result；该 assistant 及其后续内容都不能进入辅助请求。
    const trimmed = trimHistoryBeforeUnresolvedToolCall(entries);
    expect(trimmed).toHaveLength(3);
    expect(trimmed.at(-1)).toBe(entries[2]);
    expect(entries).toHaveLength(4);
  });

  it("keeps history whose tool calls all have results", () => {
    const entries: RuntimeMessageEntry[] = [
      { message: { role: "user", content: "hello" } },
      {
        message: {
          role: "assistant",
          toolCalls: [{ id: "call_1", name: "Bash", input: {} }],
        },
      },
      { message: { role: "tool", content: "ok", toolCallId: "call_1", toolName: "Bash" } },
    ];

    expect(trimHistoryBeforeUnresolvedToolCall(entries)).toHaveLength(3);
  });
});

describe("post-compact memo index", () => {
  it("injects a compact index and truncates beyond the cap", async () => {
    const memos = [
      memoFixture({ id: "m1", title: "first" }),
      memoFixture({ id: "m2", title: "second", priority: "medium" }),
    ];
    const store = {
      readSessionMemos: async () => memos,
    } as unknown as SessionStorePort;

    const entry = await buildPostCompactMemoIndexReminderEntry(store, "s1" as SessionId, {
      maxEntries: 1,
    });
    expect(entry).not.toBeNull();
    if (!entry || !("content" in entry)) throw new Error("expected attachment entry");
    expect(entry.content).toContain("[m1]");
    expect(entry.content).not.toContain("[m2]");
    expect(entry.content).toContain("more; use MemoSearch");
  });

  it("returns null when the session has no active memos", async () => {
    const store = {
      readSessionMemos: async () => [],
    } as unknown as SessionStorePort;
    expect(
      await buildPostCompactMemoIndexReminderEntry(store, "s1" as SessionId),
    ).toBeNull();
  });
});