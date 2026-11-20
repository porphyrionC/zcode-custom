import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { SessionMemoPanel } from "@/session-memo/SessionMemoPanel.js";

describe("SessionMemoPanel", () => {
  it("renders the empty state and memo actions shell", () => {
    const service = {
      readSessionMemos: vi.fn(async () => []),
      updateSessionMemo: vi.fn(async () => {
        throw new Error("not used");
      }),
      deleteSessionMemo: vi.fn(async () => ({ deleted: false, memo: null })),
    };

    const html = renderToStaticMarkup(
      createElement(
        ZCodeIntlProvider,
        { initialLocale: "en-US" },
        createElement(SessionMemoPanel, {
          service,
          sessionId: "sess_memo_panel",
          workspacePath: "/workspace/project",
          onClose: () => undefined,
        }),
      ),
    );

    expect(html).toContain("Session memos");
    expect(html).toContain("No memos yet");
    expect(html).toContain("Search titles, descriptions, bodies, or tags");
  });
});