import { Bot, Check, ChevronDown, X } from "lucide-react";
import { PersonaFace } from "@/components/PersonaFace.js";
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { usePersonas } from "@/hooks/usePersonas.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { usePersonasStore } from "@/store/personasStore.js";
import { isHiddenPersonaId } from "@zcode/shared";
import { Button } from "@/components/ui/button.js";

/**
 * 新建会话的角色选择器（草稿态）：选中值经 useDraftSessionPrewarm 随 createSession
 * 一次性绑定。已有会话不显示本组件（角色一次性绑定，不可改；会话头部用 PersonaBadge 只读展示）。
 *
 * 「默认」= 不绑定任何角色（selectedPersonaId 为 undefined）：createSession 不携带 personaId，
 * CLI 不注入角色段，会话走 ZCode 原生系统提示词栈——与未加入角色功能前的行为完全一致。
 * 按钮与面板必须如实区分「默认」和「绑定了内置角色」。
 *
 * 角色面板用 portal + 居中遮罩渲染到 document.body：composer 控制簇的
 * `overflow-hidden` 祖先会把 absolute 定位的面板整个裁掉（点击后「看起来没反应」）；
 * 面板本身独立滚动，滚轮事件不能触发关闭。
 */

function useVisiblePersonas() {
  const { personas } = usePersonas();
  return personas.filter((persona) => !isHiddenPersonaId(persona.id));
}

export function PersonaPickerPanel({
  open,
  selectedPersonaId,
  onSelect,
  onClose,
}: {
  open: boolean;
  selectedPersonaId: string | undefined;
  onSelect: (personaId: string | undefined) => void;
  onClose: () => void;
}): React.JSX.Element | null {
  const { intl } = useZCodeIntl();
  const visiblePersonas = useVisiblePersonas();
  // 老会话可能仍绑定历史默认角色 zcodium；它在 UI 上等同「默认」。
  const effectiveSelectedPersonaId =
    selectedPersonaId && !isHiddenPersonaId(selectedPersonaId) ? selectedPersonaId : undefined;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  if (!open || visiblePersonas.length === 0) return null;

  return createPortal(
    <div
      className="animate-in fade-in-0 fixed inset-0 z-[9998] flex items-center justify-center bg-black/25 p-4 backdrop-blur-[1px]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={intl.formatMessage({ id: "chat.personaPicker.label" })}
        className="bg-popover border-border animate-in fade-in-0 zoom-in-95 flex max-h-[min(80vh,680px)] w-full max-w-[720px] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="border-border/70 flex items-start justify-between gap-3 border-b px-5 py-4">
          <div>
            <div className="text-base font-semibold">
              {intl.formatMessage({ id: "chat.personaPicker.label" })}
            </div>
            <div className="text-muted-foreground mt-1 text-xs">
              {intl.formatMessage({ id: "chat.personaPicker.hint" })}
            </div>
          </div>
          <button
            type="button"
            aria-label={intl.formatMessage({ id: "common.close" })}
            className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-md p-1 transition-colors"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {/* 默认选项：显式回到「不使用角色」（选中角色后唯一的退路）。 */}
            <button
              type="button"
              aria-pressed={effectiveSelectedPersonaId === undefined}
              className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                effectiveSelectedPersonaId === undefined
                  ? "border-primary/50 bg-accent/70 ring-1 ring-primary/20"
                  : "border-border/70 hover:bg-accent/60"
              }`}
              onClick={() => {
                onSelect(undefined);
                onClose();
              }}
            >
              <span className="bg-muted text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full">
                <Bot size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">
                  {intl.formatMessage({ id: "chat.personaPicker.defaultOption" })}
                </span>
                <span className="text-muted-foreground mt-1 line-clamp-2 block text-xs">
                  {intl.formatMessage({ id: "chat.personaPicker.defaultOptionHint" })}
                </span>
              </span>
              {effectiveSelectedPersonaId === undefined ? (
                <Check className="text-primary size-4 shrink-0" />
              ) : null}
            </button>
            {visiblePersonas.map((persona) => {
              const selected = persona.id === effectiveSelectedPersonaId;
              return (
                <button
                  key={persona.id}
                  type="button"
                  aria-pressed={selected}
                  title={persona.description || persona.name}
                  className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? "border-primary/50 bg-accent/70 ring-1 ring-primary/20"
                      : "border-border/70 hover:bg-accent/60"
                  }`}
                  onClick={() => {
                    onSelect(persona.id);
                    onClose();
                  }}
                >
                  <span className="bg-muted size-11 shrink-0 overflow-hidden rounded-full">
                    <PersonaFace seed={persona.id} spec={persona.avatar} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{persona.name}</span>
                      {persona.kind === "system_preset" ? (
                        <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                          {intl.formatMessage({ id: "settings.personas.systemPreset" })}
                        </span>
                      ) : null}
                      {selected ? <Check className="text-primary ms-auto size-4 shrink-0" /> : null}
                    </span>
                    {persona.description ? (
                      <span className="text-muted-foreground mt-1 line-clamp-2 block text-xs">
                        {persona.description}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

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
  const visiblePersonas = useVisiblePersonas();
  const loading = usePersonasStore((s) => s.loading);
  const [open, setOpen] = useState(false);

  const effectiveSelectedPersonaId =
    selectedPersonaId && !isHiddenPersonaId(selectedPersonaId) ? selectedPersonaId : undefined;
  const selectedPersona = effectiveSelectedPersonaId
    ? visiblePersonas.find((persona) => persona.id === effectiveSelectedPersonaId)
    : undefined;
  const buttonLabel =
    selectedPersona?.name ?? intl.formatMessage({ id: "chat.personaPicker.default" });

  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground gap-1.5"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled || loading || visiblePersonas.length === 0}
        onClick={() => setOpen((current) => !current)}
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
      <PersonaPickerPanel
        open={open}
        selectedPersonaId={selectedPersonaId}
        onSelect={onSelect}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}

/** 会话头部的角色徽标：只读；传入 onSwitchPersona 时可打开切换面板。 */
export function PersonaBadge({
  personaId,
  onSwitchPersona,
  switchDisabled,
}: {
  personaId?: string;
  onSwitchPersona?: (personaId: string | undefined) => void;
  switchDisabled?: boolean;
}): React.JSX.Element | null {
  const { intl } = useZCodeIntl();
  const visiblePersonas = useVisiblePersonas();
  const [open, setOpen] = useState(false);
  const persona =
    personaId && !isHiddenPersonaId(personaId)
      ? visiblePersonas.find((item) => item.id === personaId)
      : undefined;

  if (!onSwitchPersona) {
    if (!persona) return null;
    const title = [
      persona.name,
      persona.description,
      intl.formatMessage({ id: "chat.personaPicker.hint" }),
    ]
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

  const label = persona?.name ?? intl.formatMessage({ id: "chat.personaPicker.default" });
  const canOpen = !switchDisabled && visiblePersonas.length > 0;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={!canOpen}
        title={
          switchDisabled
            ? intl.formatMessage({ id: "chat.personaSwitch.unavailable" })
            : intl.formatMessage({ id: "chat.personaSwitch.switch" })
        }
        className="text-muted-foreground bg-muted hover:bg-accent hover:text-foreground inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors disabled:cursor-default disabled:opacity-60"
        onClick={() => setOpen(true)}
      >
        <span className="inline-block h-3.5 w-3.5">
          {persona ? (
            <PersonaFace seed={persona.id} spec={persona.avatar} compact />
          ) : (
            <Bot size={12} />
          )}
        </span>
        {label}
        <ChevronDown size={10} />
      </button>
      <PersonaPickerPanel
        open={open}
        selectedPersonaId={personaId}
        onSelect={onSwitchPersona}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
