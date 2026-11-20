import { useEffect, useMemo, useState } from "react";
import type { ZCodeSessionMemo } from "@zcode/shared";
import type { IZCodeSessionService } from "@zcode/services";
import {
  Archive,
  CheckCircle2,
  Clock,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { Textarea } from "@/components/ui/textarea.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { cn } from "@/components/lib/utils.js";
import { useSessionMemos, type SessionMemoUpdatePatch } from "./useSessionMemos.js";

type MemoFilter = "open" | "resolved" | "archived";

export interface SessionMemoPanelProps {
  service: Pick<
    IZCodeSessionService,
    "readSessionMemos" | "updateSessionMemo" | "deleteSessionMemo"
  >;
  sessionId: string | null;
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  readOnly?: boolean;
  /** Pass the session projection revision; a change triggers a silent refresh. */
  refreshKey?: number | string | null;
  onClose(): void;
}

interface MemoEditorState {
  memo: ZCodeSessionMemo;
  title: string;
  description: string;
  body: string;
  tags: string;
  priority: "high" | "medium" | "low";
  status: "open" | "resolved" | "superseded" | "archived";
  resolution: string;
}

const COPY = {
  "zh-CN": {
    title: "会话备忘录",
    subtitle: "压缩后仍可查的工作笔记",
    search: "搜索标题、描述、正文或标签",
    open: "进行中",
    resolved: "已解决",
    archived: "已归档",
    emptyTitle: "还没有备忘录",
    emptyBody: "当模型遇到值得记住的决定、约束或失败路径时，会写到这里。",
    noSession: "打开一个会话后查看它的备忘录。",
    refresh: "刷新",
    close: "关闭",
    edit: "编辑",
    delete: "删除",
    updated: "更新于",
    reads: "次读取",
    model: "模型记录",
    user: "你修改过",
    save: "保存",
    cancel: "取消",
    editorTitle: "编辑备忘录",
    editorHint: "修正是你对模型记忆的直接纠正；模型下次写入时会先读回最新版。",
    titleField: "标题",
    descriptionField: "一句话描述（什么时候该读它）",
    bodyField: "正文",
    tagsField: "标签（逗号分隔）",
    priorityField: "优先级",
    statusField: "状态",
    resolutionField: "解决证据（标为已解决时必填）",
    resolutionRequired: "标为已解决前，请写一句证据。",
    conflict: "这条备忘录已被更新，请刷新后重试。",
    deleteTitle: "删除这条备忘录？",
    deleteBody: "删除后模型会知道它已被你删除，不会自动重建。",
    deleteConfirm: "删除",
    high: "高",
    medium: "中",
    low: "低",
    openStatus: "进行中",
    resolvedStatus: "已解决",
    supersededStatus: "已被取代",
    archivedStatus: "已归档",
    saveFailed: "保存失败",
    deleteFailed: "删除失败",
    count: "条",
    live: "实时",
    liveHint: "会话状态更新时自动同步模型新写入的备忘录",
    bodyEmpty: "（暂无正文）",
  },
  "en-US": {
    title: "Session memos",
    subtitle: "Working notes that survive compaction",
    search: "Search titles, descriptions, bodies, or tags",
    open: "Active",
    resolved: "Resolved",
    archived: "Archived",
    emptyTitle: "No memos yet",
    emptyBody: "When the model learns a decision, constraint, or dead end worth keeping, it writes it here.",
    noSession: "Open a session to see its memos.",
    refresh: "Refresh",
    close: "Close",
    edit: "Edit",
    delete: "Delete",
    updated: "Updated",
    reads: "reads",
    model: "Model note",
    user: "Edited by you",
    save: "Save",
    cancel: "Cancel",
    editorTitle: "Edit memo",
    editorHint: "Your edit is the source of truth; the model must re-read before its next update.",
    titleField: "Title",
    descriptionField: "One-line description (when to read it)",
    bodyField: "Body",
    tagsField: "Tags (comma separated)",
    priorityField: "Priority",
    statusField: "Status",
    resolutionField: "Resolution evidence (required when resolved)",
    resolutionRequired: "Write one line of evidence before marking this resolved.",
    conflict: "This memo changed elsewhere. Refresh and try again.",
    deleteTitle: "Delete this memo?",
    deleteBody: "The model will see that you deleted it and will not recreate it automatically.",
    deleteConfirm: "Delete",
    high: "High",
    medium: "Medium",
    low: "Low",
    openStatus: "Active",
    resolvedStatus: "Resolved",
    supersededStatus: "Superseded",
    archivedStatus: "Archived",
    saveFailed: "Save failed",
    deleteFailed: "Delete failed",
    count: "memos",
    live: "Live",
    liveHint: "Syncs model-written memos when the session state updates",
    bodyEmpty: "(no body)",
  },
} as const;

export function SessionMemoPanel({
  service,
  sessionId,
  workspacePath,
  workspaceIdentity,
  remoteSessionId,
  readOnly,
  refreshKey,
  onClose,
}: SessionMemoPanelProps) {
  const { locale } = useZCodeIntl();
  const copy = COPY[locale === "zh-CN" ? "zh-CN" : "en-US"];
  const { memos, loading, error, refresh, updateMemo, deleteMemo } = useSessionMemos({
    service,
    enabled: true,
    sessionId,
    workspacePath,
    ...(workspaceIdentity ? { workspaceIdentity } : {}),
    ...(remoteSessionId ? { remoteSessionId } : {}),
    refreshKey,
  });

  const [filter, setFilter] = useState<MemoFilter>("open");
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<MemoEditorState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ZCodeSessionMemo | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !editor && !deleteTarget) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, editor, onClose]);

  const counts = useMemo(
    () => ({
      open: memos.filter((memo) => memo.status === "open").length,
      resolved: memos.filter((memo) => memo.status === "resolved").length,
      archived: memos.filter(
        (memo) => memo.status === "archived" || memo.status === "superseded",
      ).length,
    }),
    [memos],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return memos
      .filter((memo) => {
        if (filter === "archived") {
          return memo.status === "archived" || memo.status === "superseded";
        }
        return memo.status === filter;
      })
      .filter((memo) => {
        if (!needle) return true;
        return [memo.title, memo.description, memo.body, memo.tags.join(" ")]
          .join("\n")
          .toLowerCase()
          .includes(needle);
      })
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }, [filter, memos, query]);

  const beginEdit = (memo: ZCodeSessionMemo) => {
    setActionError(null);
    setEditor({
      memo,
      title: memo.title,
      description: memo.description,
      body: memo.body,
      tags: memo.tags.join(", "),
      priority: memo.priority,
      status: memo.status === "deleted" ? "open" : memo.status,
      resolution: memo.resolution ?? "",
    });
  };

  const saveEditor = async () => {
    if (!editor) return;
    if (editor.status === "resolved" && !editor.resolution.trim()) {
      setActionError(copy.resolutionRequired);
      return;
    }
    setSaving(true);
    setActionError(null);
    try {
      const patch: SessionMemoUpdatePatch = {
        title: editor.title.trim(),
        description: editor.description.trim(),
        body: editor.body,
        tags: editor.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
        priority: editor.priority,
        status: editor.status,
        expectedVersion: editor.memo.version,
        ...(editor.status === "resolved" ? { resolution: editor.resolution.trim() } : {}),
      };
      await updateMemo(editor.memo.id, patch);
      setEditor(null);
    } catch (cause) {
      setActionError(
        cause instanceof Error && /conflict|version/i.test(cause.message)
          ? copy.conflict
          : `${copy.saveFailed}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setActionError(null);
    try {
      await deleteMemo(deleteTarget.id, deleteTarget.version);
      setDeleteTarget(null);
      if (expandedId === deleteTarget.id) setExpandedId(null);
    } catch (cause) {
      setActionError(
        `${copy.deleteFailed}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  };

  const formatTime = (timestamp: number) =>
    new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(timestamp));

  return (
    <div
      data-testid="session-memo-panel"
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
    >
      <button
        type="button"
        aria-label={copy.close}
        className="absolute inset-0 bg-black/15 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <aside className="relative flex h-full w-[min(460px,100vw)] flex-col border-s border-[var(--color-border)] bg-[var(--color-background)] shadow-2xl">
        <header className="flex items-start gap-3 border-b border-[var(--color-border)] px-4 py-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-input)] text-[var(--color-foreground)]">
            <StickyNote className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <h2 className="truncate text-sm font-semibold text-[var(--color-foreground)]">
                {copy.title}
              </h2>
              <span className="text-xs text-[var(--color-foreground-subtle)]">
                {memos.length} {copy.count}
              </span>
              <span
                className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400"
                title={copy.liveHint}
              >
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {copy.live}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-[var(--color-foreground-subtle)]">
              {copy.subtitle}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copy.refresh}
            title={copy.refresh}
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copy.close}
            title={copy.close}
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        </header>

        <div className="border-b border-[var(--color-border)] px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--color-foreground-subtle)]" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={copy.search}
              className="h-8 ps-8 text-xs"
            />
          </div>
          <div className="mt-2 flex items-center gap-1">
            {(["open", "resolved", "archived"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
                  filter === tab
                    ? "bg-[var(--color-input)] font-medium text-[var(--color-foreground)]"
                    : "text-[var(--color-foreground-subtle)] hover:bg-[var(--color-hover)] hover:text-[var(--color-foreground)]",
                )}
              >
                {copy[tab]}
                <span className="rounded-full bg-[var(--color-background)] px-1.5 text-[10px] tabular-nums text-[var(--color-foreground-subtle)]">
                  {counts[tab]}
                </span>
              </button>
            ))}
          </div>
        </div>

        {actionError ? (
          <div className="mx-4 mt-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {actionError}
          </div>
        ) : null}
        {error ? (
          <div className="mx-4 mt-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {!sessionId ? (
            <div className="flex h-full items-center justify-center px-8 text-center text-sm text-[var(--color-foreground-subtle)]">
              {copy.noSession}
            </div>
          ) : loading && memos.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="size-5 animate-spin text-[var(--color-foreground-subtle)]" />
            </div>
          ) : visible.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-8 text-center">
              <div className="flex size-12 items-center justify-center rounded-2xl bg-[var(--color-input)]">
                <StickyNote className="size-5 text-[var(--color-foreground-subtle)]" />
              </div>
              <p className="mt-3 text-sm font-medium text-[var(--color-foreground)]">
                {copy.emptyTitle}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--color-foreground-subtle)]">
                {copy.emptyBody}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {visible.map((memo) => {
                const expanded = expandedId === memo.id;
                return (
                  <article
                    key={memo.id}
                    className={cn(
                      "rounded-xl border border-[var(--color-border)] bg-[var(--color-popover)] transition-colors",
                      expanded
                        ? "border-[var(--color-border-hover)]"
                        : "hover:border-[var(--color-border-hover)]",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : memo.id)}
                      className="w-full px-3 py-2.5 text-start"
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className={cn(
                            "mt-1 size-2 shrink-0 rounded-full",
                            memo.priority === "high"
                              ? "bg-rose-500"
                              : memo.priority === "medium"
                                ? "bg-amber-500"
                                : "bg-slate-400",
                          )}
                          title={`${copy.priorityField}: ${copy[memo.priority]}`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--color-foreground)]">
                              {memo.title}
                            </h3>
                            <StatusPill status={memo.status} copy={copy} />
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--color-foreground-subtle)]">
                            {memo.description}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--color-foreground-subtle)]">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="size-3" />
                              {formatTime(memo.updatedAt)}
                            </span>
                            <span>
                              {memo.author === "user" ? copy.user : copy.model}
                            </span>
                            {memo.readCount > 0 ? (
                              <span>
                                {memo.readCount} {copy.reads}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      {memo.tags.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1 ps-4">
                          {memo.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-1 rounded-full bg-[var(--color-input)] px-2 py-0.5 text-[10px] text-[var(--color-foreground-subtle)]"
                            >
                              <Tag className="size-2.5" />
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </button>
                    {expanded ? (
                      <div className="border-t border-[var(--color-border)] px-3 py-3">
                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--color-foreground)]">
                          {memo.body.trim() || copy.bodyEmpty}
                        </p>
                        {memo.resolution ? (
                          <div className="mt-2 rounded-lg bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                            {memo.resolution}
                          </div>
                        ) : null}
                        {!readOnly ? (
                          <div className="mt-3 flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => beginEdit(memo)}
                            >
                              <Pencil className="size-3" />
                              {copy.edit}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              onClick={() => setDeleteTarget(memo)}
                            >
                              <Trash2 className="size-3" />
                              {copy.delete}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      <Dialog open={editor !== null} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{copy.editorTitle}</DialogTitle>
            <DialogDescription>{copy.editorHint}</DialogDescription>
          </DialogHeader>
          {editor ? (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--color-foreground)]">
                  {copy.titleField}
                </span>
                <Input
                  value={editor.title}
                  onChange={(event) => setEditor({ ...editor, title: event.target.value })}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--color-foreground)]">
                  {copy.descriptionField}
                </span>
                <Input
                  value={editor.description}
                  onChange={(event) =>
                    setEditor({ ...editor, description: event.target.value })
                  }
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--color-foreground)]">
                  {copy.bodyField}
                </span>
                <Textarea
                  rows={8}
                  value={editor.body}
                  onChange={(event) => setEditor({ ...editor, body: event.target.value })}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--color-foreground)]">
                    {copy.statusField}
                  </span>
                  <select
                    value={editor.status}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        status: event.target.value as MemoEditorState["status"],
                      })
                    }
                    className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-background)] px-2 text-xs text-[var(--color-foreground)]"
                  >
                    <option value="open">{copy.openStatus}</option>
                    <option value="resolved">{copy.resolvedStatus}</option>
                    <option value="superseded">{copy.supersededStatus}</option>
                    <option value="archived">{copy.archivedStatus}</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--color-foreground)]">
                    {copy.priorityField}
                  </span>
                  <select
                    value={editor.priority}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        priority: event.target.value as MemoEditorState["priority"],
                      })
                    }
                    className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-background)] px-2 text-xs text-[var(--color-foreground)]"
                  >
                    <option value="high">{copy.high}</option>
                    <option value="medium">{copy.medium}</option>
                    <option value="low">{copy.low}</option>
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--color-foreground)]">
                  {copy.tagsField}
                </span>
                <Input
                  value={editor.tags}
                  onChange={(event) => setEditor({ ...editor, tags: event.target.value })}
                />
              </label>
              {editor.status === "resolved" ? (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--color-foreground)]">
                    {copy.resolutionField}
                  </span>
                  <Textarea
                    rows={2}
                    value={editor.resolution}
                    onChange={(event) =>
                      setEditor({ ...editor, resolution: event.target.value })
                    }
                  />
                </label>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditor(null)}>
              {copy.cancel}
            </Button>
            <Button type="button" onClick={() => void saveEditor()} disabled={saving}>
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {copy.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>{copy.deleteBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()}>
              {copy.deleteConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function StatusPill({
  status,
  copy,
}: {
  status: ZCodeSessionMemo["status"];
  copy: (typeof COPY)["zh-CN"] | (typeof COPY)["en-US"];
}) {
  const label =
    status === "open"
      ? copy.openStatus
      : status === "resolved"
        ? copy.resolvedStatus
        : status === "superseded"
          ? copy.supersededStatus
          : status === "archived"
            ? copy.archivedStatus
            : copy.archivedStatus;
  const Icon =
    status === "open" ? Clock : status === "resolved" ? CheckCircle2 : Archive;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px]",
        status === "open"
          ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : status === "resolved"
            ? "border-sky-500/20 bg-sky-500/10 text-sky-700 dark:text-sky-300"
            : "border-[var(--color-border)] bg-[var(--color-input)] text-[var(--color-foreground-subtle)]",
      )}
    >
      <Icon className="size-2.5" />
      {label}
    </span>
  );
}