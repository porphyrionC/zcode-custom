import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Users, LoaderCircle, Check, AlertCircle } from "lucide-react";
import type { IServiceAccessor } from "@zcode/services";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { Button } from "@/components/ui/button.js";
import { useServices } from "@/hooks/useServices.js";
import { PersonaFace } from "@/components/PersonaFace.js";

/**
 * 主会话头部的成员入口（3a UI）：👥 N 按钮 + portal 下拉列表。
 * 数据源 = member/list 协议 op（成员会话 = 主会话下的 member_child 子会话）。
 * 行内显示：头像（按成员会话 id 生成）、名字、职责、运行状态（执行中/空闲）、最近结论摘要。
 * 点击行 → 在侧窗打开成员会话（interactive，用户可直接交谈）。
 * 运行中状态连同 sessions-index 变化刷新（由调用方传 refreshKey）。
 */
export interface MemberListEntry {
  memberSessionId: string;
  memberName: string;
  duty: string;
  removed: boolean;
  running: boolean;
  task?: string;
  lastConclusion?: string;
  lastStatus?: "done" | "stopped" | "failed";
}

export function MemberBar({
  sessionId,
  workspacePath,
  workspaceIdentity,
  refreshKey,
  onOpenMember,
}: {
  sessionId: string;
  workspacePath: string;
  workspaceIdentity?: string;
  /** 变化时重新拉取成员列表（如 sessions-index 帧 / 会话流事件）。 */
  refreshKey?: unknown;
  onOpenMember: (member: MemberListEntry) => void;
}): React.JSX.Element | null {
  const { intl } = useZCodeIntl();
  const services: IServiceAccessor = useServices();
  const sessionService = services.zcodeSessionService;
  const [members, setMembers] = useState<MemberListEntry[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const refresh = useMemo(
    () => async (): Promise<void> => {
      if (!sessionService) return;
      try {
        setLoading(true);
        const result = await sessionService.memberList({
          sessionId,
          workspacePath,
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
        });
        setMembers(result.members.filter((m) => !m.removed));
      } catch {
        // 列表接口失败不打扰主流程；保持上次结果。
      } finally {
        setLoading(false);
      }
    },
    [sessionId, sessionService, workspaceIdentity, workspacePath],
  );

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  const updateCoords = (): void => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCoords({ left: Math.max(8, rect.left - 180), top: rect.bottom + 6 });
  };

  // 外点 / Esc / 视口变化关闭。
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (!buttonRef.current?.contains(target) && !dropdownRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    const onViewport = (): void => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", onViewport, true);
    window.addEventListener("resize", onViewport);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onViewport, true);
      window.removeEventListener("resize", onViewport);
    };
  }, [open]);

  if (members.length === 0 && !loading) return null;

  const runningCount = members.filter((m) => m.running).length;

  return (
    <div className="relative">
      <Button
        ref={buttonRef}
        type="button"
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="pointer-events-auto gap-1 bg-[var(--color-popover)] shadow-md"
        title={intl.formatMessage({ id: "chat.members.entryTitle" })}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          updateCoords();
          setOpen(true);
          void refresh();
        }}
      >
        <Users className="size-3.5" />
        {members.length}
        {runningCount > 0 ? (
          <span className="size-1.5 rounded-full bg-[var(--color-success,#22c55e)]" aria-hidden />
        ) : null}
      </Button>
      {open && coords
        ? createPortal(
            <div
              ref={dropdownRef}
              role="dialog"
              aria-label={intl.formatMessage({ id: "chat.members.entryTitle" })}
              className="bg-popover border-border fixed z-[9999] max-h-96 w-80 overflow-y-auto rounded-lg border p-1 shadow-lg"
              style={{ left: coords.left, top: coords.top }}
            >
              <div className="text-muted-foreground flex items-center justify-between px-3 py-1.5 text-xs">
                <span>
                  {intl.formatMessage({ id: "chat.members.count" }, { n: String(members.length) })}
                </span>
                {loading ? <LoaderCircle className="size-3 animate-spin" /> : null}
              </div>
              {members.map((member) => (
                <button
                  key={member.memberSessionId}
                  type="button"
                  className="hover:bg-accent flex w-full items-start gap-2 rounded-md px-3 py-2 text-left"
                  onClick={() => {
                    onOpenMember(member);
                    setOpen(false);
                  }}
                >
                  <span className="mt-0.5 block size-6 shrink-0">
                    <PersonaFace seed={member.memberSessionId} compact />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{member.memberName}</span>
                      {member.running ? (
                        <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--color-success,#22c55e)]">
                          <LoaderCircle className="size-3 animate-spin" />
                          {intl.formatMessage({ id: "chat.members.running" })}
                        </span>
                      ) : member.lastStatus === "failed" ? (
                        <span className="text-destructive flex shrink-0 items-center gap-1 text-[11px]">
                          <AlertCircle className="size-3" />
                          {intl.formatMessage({ id: "chat.members.failed" })}
                        </span>
                      ) : member.lastConclusion ? (
                        <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-[11px]">
                          <Check className="size-3" />
                          {intl.formatMessage({ id: "chat.members.idle" })}
                        </span>
                      ) : null}
                    </span>
                    {member.duty ? (
                      <span className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">
                        {member.duty}
                      </span>
                    ) : null}
                    {!member.running && member.lastConclusion ? (
                      <span className="text-muted-foreground mt-0.5 line-clamp-2 text-xs">
                        {member.lastConclusion}
                      </span>
                    ) : member.running && member.task ? (
                      <span className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">
                        {member.task}
                      </span>
                    ) : null}
                  </span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}