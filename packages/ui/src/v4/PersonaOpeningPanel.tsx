import { Sparkles } from "lucide-react";
import { PersonaFace } from "@/components/PersonaFace.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { PersonaMeta } from "@zcode/shared";

/**
 * 草稿态选定非默认角色后的开场白卡片。
 * 内容来自 persona.opening（设置 → 角色可编辑），留空时调用方不渲染本组件。
 */
export function PersonaOpeningPanel({
  persona,
}: {
  persona: PersonaMeta;
}): React.JSX.Element | null {
  const { intl } = useZCodeIntl();
  const opening = persona.opening?.trim() ?? "";
  if (!opening) return null;

  return (
    // 不用 transform/filter 入场动画和 blur 装饰层：卡片位于滚动容器内，长时间运行后
    // Chromium 的合成层可能停在旧偏移，出现“卡片上半截被截断/内容错位”的残影。
    // min-h-full 让卡片高于视口时由外层滚动，而不是在 flex 居中里向上下溢出被裁掉。
    <div className="flex min-h-full w-full items-center justify-center px-4 py-6">
      <section
        aria-label={intl.formatMessage(
          { id: "chat.personaOpening.ariaLabel" },
          { name: persona.name },
        )}
        className="relative w-full max-w-2xl rounded-3xl border border-border/70 bg-[var(--color-card)] p-6 shadow-xl/10 sm:p-8"
      >

        <div className="relative flex items-start gap-4">
          <div className="relative shrink-0">
            <span className="ring-border/70 block size-16 overflow-hidden rounded-full shadow-sm ring-1">
              <PersonaFace
                seed={persona.id}
                spec={persona.avatar}
                title={persona.name}
                size={64}
                compact
              />
            </span>
            <span className="border-primary/20 bg-primary/10 text-primary absolute -end-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full border shadow-sm">
              <Sparkles size={12} />
            </span>
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-xl font-semibold leading-snug text-foreground">
                {persona.name}
              </h2>
              {persona.kind === "system_preset" ? (
                <span className="bg-primary/10 text-primary rounded-md px-2 py-0.5 text-ui-xs font-medium">
                  {intl.formatMessage({ id: "settings.personas.systemPreset" })}
                </span>
              ) : null}
            </div>
            {persona.description ? (
              <p className="text-muted-foreground mt-1.5 line-clamp-2 text-ui-base leading-6">
                {persona.description}
              </p>
            ) : null}
          </div>
        </div>

        <p className="relative mt-5 whitespace-pre-wrap text-ui-base leading-7 text-foreground/90">
          {opening}
        </p>

        <div className="border-border/60 text-foreground-subtlest relative mt-5 flex items-center gap-1.5 border-t pt-3 text-ui-xs">
          <Sparkles aria-hidden="true" className="shrink-0" size={12} />
          <span className="min-w-0 truncate">
            {intl.formatMessage({ id: "chat.personaOpening.hint" })}
          </span>
        </div>
      </section>
    </div>
  );
}
