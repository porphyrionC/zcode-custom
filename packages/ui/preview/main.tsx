import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ZCodeSessionMemo } from "@zcode/shared";
import "../src/styles.css";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { SessionMemoPanel } from "@/session-memo/SessionMemoPanel.js";
import { Button } from "@/components/ui/button.js";

const now = Date.now();
const memos: ZCodeSessionMemo[] = [
  {
    id: "m_auth",
    title: "认证重试失败的根因",
    description: "改 auth retry 之前先读，避免再查一遍 401 日志",
    body: [
      "根因：401 之后 token 缓存没有失效，重试仍然带旧 token。",
      "",
      "修复位置：src/auth/retry.ts 的 invalidateTokenCache()。",
      "验证：pnpm test auth -- retry 全绿。",
    ].join("\n"),
    status: "open",
    priority: "high",
    tags: ["auth", "bug"],
    author: "model",
    evidence: [
      { type: "tool_call", id: "tc_auth_1" },
      { type: "file", path: "src/auth/retry.ts", lines: "42-58" },
    ],
    dependsOn: ["src/auth/retry.ts"],
    version: 2,
    createdAt: now - 1000 * 60 * 42,
    updatedAt: now - 1000 * 60 * 3,
    readCount: 4,
  },
  {
    id: "m_constraint",
    title: "用户约束：不要动 migrations",
    description: "任何 schema 调整都先征得同意",
    body: "用户明确说过：这次任务不要修改 migrations，也不要重建本地数据库。需要改 schema 时先问。",
    status: "open",
    priority: "high",
    tags: ["constraint", "db"],
    author: "user",
    evidence: [{ type: "user", note: "第 7 轮用户原话" }],
    dependsOn: [],
    version: 1,
    createdAt: now - 1000 * 60 * 26,
    updatedAt: now - 1000 * 60 * 12,
    readCount: 1,
  },
  {
    id: "m_cache",
    title: "压缩后缓存断点位置",
    description: "排查 prompt cache 失效时读",
    body: "动态内容只能放历史末尾；放进 system prompt 会让 dynamic 断点之后整段历史重算。",
    status: "resolved",
    priority: "medium",
    tags: ["cache", "compact"],
    author: "model",
    evidence: [{ type: "file", path: "context/builder.ts", lines: "274-293" }],
    dependsOn: [],
    resolution: "用 session memo index 放进 post-compact reminder 验证通过。",
    version: 3,
    createdAt: now - 1000 * 60 * 60 * 5,
    updatedAt: now - 1000 * 60 * 60,
    readCount: 2,
  },
  {
    id: "m_old",
    title: "旧的 flaky 测试排查",
    description: "已过期，仅留作归档",
    body: "Windows 下 sqlite shm 清理可能 EBUSY，先关 store 再删临时目录。",
    status: "archived",
    priority: "low",
    tags: ["windows", "test"],
    author: "model",
    evidence: [],
    dependsOn: [],
    version: 1,
    createdAt: now - 1000 * 60 * 60 * 30,
    updatedAt: now - 1000 * 60 * 60 * 24,
    readCount: 0,
  },
];

let liveSequence = 0;

function createLiveMemo(): ZCodeSessionMemo {
  liveSequence += 1;
  const timestamp = Date.now();
  return {
    id: `m_live_${liveSequence}`,
    title: `模型刚写入的备忘录 #${liveSequence}`,
    description: "实时同步验证：这条应该在 1 秒内自动出现",
    body: "预览页模拟 curator 在面板打开期间写入一条新备忘录。",
    status: "open",
    priority: "medium",
    tags: ["live", "demo"],
    author: "model",
    evidence: [],
    dependsOn: [],
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    readCount: 0,
  };
}

function addLiveMemo(): void {
  memos.unshift(createLiveMemo());
}

function DemoControls({ onWrite }: { onWrite: () => void }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      addLiveMemo();
      setCount((current) => current + 1);
      onWrite();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [onWrite]);

  return (
    <div className="fixed bottom-5 left-5 z-[60] w-72 rounded-xl border border-[var(--color-border)] bg-[var(--color-popover)] p-3 shadow-xl">
      <div className="text-xs font-semibold text-[var(--color-foreground)]">实时同步演示</div>
      <p className="mt-1 text-[11px] leading-relaxed text-[var(--color-foreground-subtle)]">
        点击按钮模拟模型写入一条备忘录，会话 revision 变化后面板会自动刷新；6 秒后也会自动写入一条。
      </p>
      <Button
        type="button"
        size="sm"
        className="mt-2 w-full"
        onClick={() => {
          addLiveMemo();
          setCount((current) => current + 1);
          onWrite();
        }}
      >
        模拟模型写入
      </Button>
      <p className="mt-2 text-[10px] text-[var(--color-foreground-subtle)]">
        已模拟写入 {count} 条
      </p>
    </div>
  );
}

const service = {
  async readSessionMemos() {
    return memos.filter((memo) => memo.status !== "deleted");
  },
  async updateSessionMemo(input: {
    id: string;
    title?: string;
    description?: string;
    body?: string;
    status?: "open" | "resolved" | "superseded" | "archived";
    priority?: "high" | "medium" | "low";
    tags?: string[];
    resolution?: string;
  }) {
    const index = memos.findIndex((memo) => memo.id === input.id);
    const current = memos[index];
    if (!current) throw new Error("memo_not_found");
    const next: ZCodeSessionMemo = {
      ...current,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
      author: "user" as const,
      version: current.version + 1,
      updatedAt: Date.now(),
    };
    memos[index] = next;
    return next;
  },
  async deleteSessionMemo(input: { id: string }) {
    const index = memos.findIndex((memo) => memo.id === input.id);
    const current = memos[index];
    if (!current) return { deleted: false, memo: null };
    const next: ZCodeSessionMemo = { ...current, status: "deleted" as const, updatedAt: Date.now() };
    memos[index] = next;
    return { deleted: true, memo: next };
  },
};

function PreviewApp() {
  const [revision, setRevision] = useState(0);
  return (
    <>
      <SessionMemoPanel
        service={service as never}
        sessionId="sess_preview"
        workspacePath="/workspace/project"
        refreshKey={revision}
        onClose={() => {
          // Preview only.
        }}
      />
      <DemoControls onWrite={() => setRevision((current) => current + 1)} />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <ZCodeIntlProvider initialLocale="zh-CN">
    <div className="h-screen bg-[var(--color-background)]" />
    <PreviewApp />
  </ZCodeIntlProvider>,
);