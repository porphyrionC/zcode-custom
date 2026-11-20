import { Bot, ChevronDown } from "lucide-react";
import { PersonaFace } from "@/components/PersonaFace.js";
import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { usePersonas } from "@/hooks/usePersonas.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { usePersonasStore, resolveDisplayPersona } from "@/store/personasStore.js";
import { Button } from "@/components/ui/button.js";

/**
 * 新建会话的角色选择器（草稿态）：选中值经 useDraftSessionPrewarm 随 createSession
 * 一次性绑定。已有会话不显示本组件（角色一次性绑定，不可改；会话头部用 PersonaBadge 只读展示）。
 *
 * 「默认」= 不绑定任何角色（selectedPersonaId 为 undefined）：createSession 不携带 personaId，
 * CLI 不注入角色段，会话走 ZCode 原生系统提示词栈——与未加入角色功能前的行为完全一致。
 * 按钮与下拉必须如实区分「默认」和「绑定了内置角色」。
 *
 * 下拉用 portal + fixed 定位渲染到 document.body：composer 控制簇的
 * `overflow-hidden` 祖先会把 absolute 定位的下拉整个裁掉（点击后「看起来没反应」），
 * portal 是唯一能稳定逃出裁剪链的渲染方式。
 */
export function PersonaPicker({
  selectedPersonaId,
  onSelect,
  disabled,
}: {
  selectedPersonaId: string | undefined;
  onSelect: (personaId: string | undefined) => void;
  disabled?: boolean;
}): React.JSX.Element {
  const { intl } = useZCodeIntl();
  const { personas } = usePersonas();
  const loading = usePersonasStore((s) => s.loading);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; bottom: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedPersona = selectedPersonaId
    ? personas.find((p) => p.id === selectedPersonaId)
    : undefined;
  const buttonLabel =
    selectedPersona?.name ?? intl.formatMessage({ id: "chat.personaPicker.default" });

  const updateCoords = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    // 上开（工具条在输入框下方）；左对齐按钮，右缘超出视口时右对齐收拢。
    const estimatedWidth = 240;
    const left = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - estimatedWidth - 8),
    );
    setCoords({ left, bottom: window.innerHeight - rect.top + 6 });
  }, []);

  const openDropdown = useCallback(() => {
    updateCoords();
    setOpen(true);
  }, [updateCoords]);

  // open 时才挂外点关闭 / Esc / 滚动视口变化监听；portal 内容不在 ref 子树内，
  // 外点关闭需同时排除按钮与浮层两个节点。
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
    const onViewportChange = (): void => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // scroll 用捕获阶段：任何容器的滚动都应关闭浮层，避免位置漂移。
    document.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open]);

  // 打开当帧先按按钮当前位置摆好，避免 portal 首帧闪现在 (0,0)。
  useLayoutEffect(() => {
    if (open) updateCoords();
  }, [open, updateCoords]);

  return (
    <div className="relative">
      <Button
        ref={buttonRef}
        variant="ghost"
        size="sm"
        className="text-muted-foreground gap-1.5"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled || loading || personas.length === 0}
        onClick={() => (open ? setOpen(false) : openDropdown())}
      >
        <span className="inline-block h-3.5 w-3.5 shrink-0">
          {selectedPersona ? (
            <PersonaFace seed={selectedPersona.id} spec={selectedPersona.avatar} compact />
          ) : (
            <Bot size={14} />
          )}
        </span>
        <span className="max-w-32 truncate">{buttonLabel}</span>
        <ChevronDown size={12} />
      </Button>
      {open && coords && personas.length > 0
        ? createPortal(
            <div
              ref={dropdownRef}
              role="listbox"
              aria-label={buttonLabel}
              className="bg-popover border-border animate-in fade-in-0 zoom-in-95 fixed z-[9999] max-h-72 min-w-56 overflow-y-auto rounded-lg border p-1 shadow-lg"
              style={{ left: coords.left, bottom: coords.bottom }}
            >
              {/* 默认选项：显式回到「不使用角色」（选中角色后唯一的退路）。 */}
              <button
                type="button"
                role="option"
                aria-selected={selectedPersonaId === undefined}
                className={`flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-accent ${
                  selectedPersonaId === undefined ? "bg-accent/60" : ""
                }`}
                onClick={() => {
                  onSelect(undefined);
                  setOpen(false);
                }}
              >
                <span className="text-sm font-medium">
                  {intl.formatMessage({ id: "chat.personaPicker.defaultOption" })}
                </span>
                <span className="text-muted-foreground line-clamp-1 text-xs">
                  {intl.formatMessage({ id: "chat.personaPicker.defaultOptionHint" })}
                </span>
              </button>
              {personas.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={p.id === selectedPersonaId}
                  className={`flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-accent ${
                    p.id === selectedPersonaId ? "bg-accent/60" : ""
                  }`}
                  onClick={() => {
                    onSelect(p.id);
                    setOpen(false);
                  }}
                >
                  <span className="text-sm font-medium">{p.name}</span>
                  {p.description && (
                    <span className="text-muted-foreground line-clamp-1 text-xs">
                      {p.description}
                    </span>
                  )}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

/** 会话头部的只读角色徽标：按会话绑定显示；绑定失效回落默认角色（不改写存储）。
 * tooltip 同时交代「角色一次性绑定，仅对新会话生效」的切换语义。 */
export function PersonaBadge({ personaId }: { personaId?: string }): React.JSX.Element | null {
  const { intl } = useZCodeIntl();
  const { personas, defaultPersonaId } = usePersonas();
  const persona = resolveDisplayPersona(personas, defaultPersonaId, personaId);
  if (!persona) return null;
  const title = [persona.name, persona.description, intl.formatMessage({ id: "chat.personaPicker.hint" })]
    .filter(Boolean)
    .join(" — ");
  return (
    <span
      className="text-muted-foreground bg-muted inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs"
      title={title}
    >
      <span className="inline-block h-3.5 w-3.5">
        <PersonaFace seed={persona.id} spec={persona.avatar} compact />
      </span>
      {persona.name}
    </span>
  );
}
