import { describe, expect, it } from "vitest";
import type { SessionId, SessionMemo, SessionStorePort } from "@zcode/contracts";
import {
  buildSessionMemoCompactInstructions,
  buildSessionMemoCurationPrompt,
  parseSessionMemoCurationReport,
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