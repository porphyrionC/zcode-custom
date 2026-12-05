import { useMemo, useState } from "react";
import {
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserRoundCog,
} from "lucide-react";
import { PersonaFace } from "@/components/PersonaFace.js";
import { cn } from "@/components/lib/utils.js";
import {
  ZCODE_AGENT_PROVIDER,
  isHiddenPersonaId,
  type PersonaMeta,
  type PersonaUpsertInput,
} from "@zcode/shared";
import type { ModelSelectGroup } from "@/ModelConfigSelect.js";
import { buildRegistryModelSelectGroups } from "@/lib/modelSelectionGroups.js";
import { useModelSelectionServiceView } from "@/hooks/useModelSelectionView.js";
import { useBaseWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import { ModelConfigSelect } from "@/ModelConfigSelect.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { Textarea } from "@/components/ui/textarea.js";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { useConfirmDialog } from "@/hooks/useConfirmDialog.js";
import { useServices } from "@/hooks/useServices.js";
import { usePersonas } from "@/hooks/usePersonas.js";
import { usePersonasStore } from "@/store/personasStore.js";
import { SettingsFormActions } from "@/settings/SettingsFormActions.js";

const MODEL_ITEM_NEVER_LOCKED = (): boolean => false;

/**
 * 设置页「角色」分区：会话可绑定的附加身份提示词（移植自 Deva 的 personas 层）。
 * 角色是全局资源；新建会话时选择，会话内只读（绑定一次性）。内置角色不可删除。
 */
export function PersonasSection() {
  const { intl } = useZCodeIntl();
  const confirmDialog = useConfirmDialog();
  const { personasService } = useServices();
  const { personas, loading, error, operatingPersonaId } = usePersonas();
  const upsert = usePersonasStore((s) => s.upsert);
  const remove = usePersonasStore((s) => s.remove);
  const refresh = usePersonasStore((s) => s.refresh);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<PersonaMeta | null>(null);
  const [query, setQuery] = useState("");

  const t = (id: string): string => intl.formatMessage({ id });

  const visiblePersonas = personas.filter((p) => !isHiddenPersonaId(p.id));
  const filtered = visiblePersonas.filter((p) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
  });

  const openCreate = (): void => {
    setEditing(null);
    setShowForm(true);
  };

  const openEdit = (persona: PersonaMeta): void => {
    setEditing(persona);
    setShowForm(true);
  };

  const handleDelete = async (persona: PersonaMeta): Promise<void> => {
    if (persona.builtIn) return;
    const ok = await confirmDialog({
      title: t("settings.personas.deleteTitle"),
      description: intl.formatMessage(
        { id: "settings.personas.deleteDescription" },
        { name: persona.name },
      ),
      confirmLabel: t("settings.personas.delete"),
    });
    if (!ok || !personasService) return;
    await remove(persona.id, personasService);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-2xl text-ui-base leading-relaxed">
          {t("settings.personas.subtitle")}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("settings.personas.refresh")}
            disabled={loading || !personasService}
            onClick={() => personasService && void refresh(personasService)}
          >
            <RefreshCw className={loading ? "animate-spin" : undefined} size={16} />
          </Button>
          <Button onClick={openCreate} disabled={!personasService}>
            <Plus size={16} />
            {t("settings.personas.create")}
          </Button>
        </div>
      </div>

      {/* 搜索与计数放在同一行，卡片网格才是页面主体。 */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="text-foreground-subtlest pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
            size={15}
          />
          <Input
            className="ps-9"
            placeholder={t("settings.personas.searchPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="border-border bg-card text-muted-foreground shrink-0 rounded-full border px-2.5 py-1 text-ui-xs tabular-nums">
          {intl.formatMessage({ id: "settings.personas.count" }, { count: filtered.length })}
        </span>
      </div>

      {error && <p className="text-destructive text-ui-base">{error}</p>}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(252px,1fr))] gap-3">
        {loading && personas.length === 0
          ? Array.from({ length: 3 }, (_, index) => (
              <div
                key={`persona-skeleton-${index}`}
                className="border-border/70 bg-card h-[210px] animate-pulse rounded-2xl border"
              />
            ))
          : null}
        {filtered.map((persona) => {
          const isSystem = persona.kind === "system_preset";
          return (
            <article
              key={persona.id}
              className={cn(
                "group bg-card relative flex flex-col rounded-2xl border p-5 shadow-sm transition-[border-color,box-shadow] duration-200 hover:shadow-md",
                isSystem
                  ? "border-primary/25 hover:border-primary/45"
                  : "border-border/80 hover:border-border-hover",
              )}
            >
              <div className="flex items-start gap-3.5">
                <div className="relative shrink-0">
                  <span className="ring-border/70 block h-14 w-14 overflow-hidden rounded-full shadow-sm ring-1">
                    <PersonaFace
                      seed={persona.id}
                      spec={persona.avatar}
                      title={persona.name}
                      size={56}
                      compact
                    />
                  </span>
                  {isSystem ? (
                    <span className="border-primary/20 bg-primary/10 text-primary absolute -end-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full border shadow-sm">
                      <Sparkles size={10} />
                    </span>
                  ) : null}
                </div>
                <div className="min-w-0 flex-1 pt-0.5">
                  <h3 className="truncate text-ui-lg font-semibold leading-snug text-foreground">
                    {persona.name}
                  </h3>
                  <p className="text-foreground-subtlest mt-1 truncate text-ui-xs">@{persona.id}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {persona.builtIn ? (
                      <span className="bg-muted text-muted-foreground rounded-md px-2 py-0.5 text-ui-xs font-medium">
                        {t("settings.personas.builtIn")}
                      </span>
                    ) : null}
                    {isSystem ? (
                      <span className="bg-primary/10 text-primary rounded-md px-2 py-0.5 text-ui-xs font-medium">
                        {t("settings.personas.systemPreset")}
                      </span>
                    ) : persona.builtIn ? null : (
                      <span className="border-border/80 bg-background text-foreground-subtle rounded-md border px-2 py-0.5 text-ui-xs">
                        {t("settings.personas.custom")}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <p
                className={cn(
                  "mt-4 line-clamp-2 min-h-12 max-h-12 text-ui-base leading-6",
                  persona.description ? "text-muted-foreground" : "text-foreground-subtlest",
                )}
              >
                {persona.description || t("settings.personas.noDescription")}
              </p>

              {/* 名片脚注：左侧说明使用方式，右侧保留编辑/删除操作。 */}
              <div className="border-border/60 mt-auto flex items-center justify-between gap-2 border-t pt-3">
                <span className="text-foreground-subtlest inline-flex min-w-0 items-center gap-1.5 text-ui-xs">
                  <Sparkles className="shrink-0" size={12} />
                  <span className="truncate">{t("settings.personas.cardHint")}</span>
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("settings.personas.edit")}
                    disabled={operatingPersonaId === persona.id}
                    onClick={() => openEdit(persona)}
                  >
                    <Pencil size={14} />
                  </Button>
                  {!persona.builtIn ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("settings.personas.delete")}
                      className="text-foreground-subtle hover:text-destructive"
                      disabled={operatingPersonaId === persona.id}
                      onClick={() => void handleDelete(persona)}
                    >
                      {operatingPersonaId === persona.id ? (
                        <LoaderCircle className="animate-spin" size={14} />
                      ) : (
                        <Trash2 size={14} />
                      )}
                    </Button>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
        {!loading && filtered.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border px-6 py-14 text-center">
            <span className="bg-muted text-muted-foreground flex h-10 w-10 items-center justify-center rounded-full">
              <UserRoundCog size={18} />
            </span>
            <p className="text-muted-foreground text-ui-base">
              {query.trim() ? t("settings.personas.noResults") : t("settings.personas.empty")}
            </p>
          </div>
        ) : null}
      </div>

      {showForm && personasService && (
        <PersonaFormDialog
          initial={editing}
          onClose={() => setShowForm(false)}
          onSave={async (input) => {
            const saved = await upsert(input, personasService);
            if (saved) setShowForm(false);
          }}
        />
      )}
    </div>
  );
}

/* ── 新建/编辑表单弹窗 ─────────────────────────────────────────────── */

function PersonaFormDialog({
  initial,
  onClose,
  onSave,
}: {
  initial: PersonaMeta | null;
  onClose: () => void;
  onSave: (input: PersonaUpsertInput) => Promise<void>;
}): React.JSX.Element {
  const { intl } = useZCodeIntl();
  const t = (id: string): string => intl.formatMessage({ id });
  const hostServices = useBaseWorkspaceServices();
  const modelSelectionRead = useModelSelectionServiceView(hostServices.modelSelectionService, true);
  const modelSelectionView =
    modelSelectionRead.state.status === "ready" ? modelSelectionRead.state.view : null;
  const modelSelectGroups = useMemo(() => {
    if (!modelSelectionView) return [] as ModelSelectGroup[];
    return buildRegistryModelSelectGroups(ZCODE_AGENT_PROVIDER, modelSelectionView, {
      apiKeyLabel: intl.formatMessage({ id: "settings.modelProvider.apiKey" }),
      codingPlanLabel: intl.formatMessage({
        id: "settings.modelProvider.connectionMode.codingPlan",
      }),
    });
  }, [intl, modelSelectionView]);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [opening, setOpening] = useState(initial?.opening ?? "");
  const [model, setModel] = useState(initial?.model ?? "");
  const [prompt, setPrompt] = useState(initial?.prompt ?? "");
  const [saving, setSaving] = useState(false);

  const canSave = name.trim().length > 0 && prompt.trim().length > 0 && !saving;

  const handleSave = async (): Promise<void> => {
    if (!canSave) return;
    setSaving(true);
    try {
      await onSave({
        ...(initial ? { id: initial.id } : {}),
        name: name.trim(),
        description: description.trim(),
        opening: opening.trim(),
        ...(initial?.avatar ? { avatar: initial.avatar } : {}),
        model: model.trim(),
        prompt: prompt.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* 长提示词不能把弹窗撑出视口：弹窗整体限高 + 表单区内部滚动（沿用
          RemoteSkillSyncDialog 的 max-h/overflow 惯例）。Textarea 是 field-sizing-content
          自适应高度，必须单独给 max-h 让它在框内滚动。 */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col gap-0 overflow-hidden">
        <DialogHeader className="shrink-0 pb-3">
          <DialogTitle>
            {initial ? t("settings.personas.editTitle") : t("settings.personas.createTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pe-1">
          {initial?.kind === "system_preset" ? (
            <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-ui-base leading-relaxed text-foreground">
              {t("settings.personas.systemPresetHint")}
            </div>
          ) : null}
          <label className="flex flex-col gap-1.5">
            <span className="text-ui-base font-medium">{t("settings.personas.fieldName")}</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-ui-base font-medium">
              {t("settings.personas.fieldDescription")}
            </span>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-ui-base font-medium">{t("settings.personas.fieldOpening")}</span>
            <Textarea
              rows={4}
              className="max-h-[24vh]"
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
            <span className="text-muted-foreground text-ui-xs">
              {t("settings.personas.fieldOpeningHint")}
            </span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-ui-base font-medium">{t("settings.personas.fieldModel")}</span>
            <ModelConfigSelect
              modelGroups={modelSelectGroups}
              normalizedValue={model}
              triggerLabel={model || t("settings.personas.fieldModelFollowSession")}
              showManageModelsAction={false}
              lockReasonMessage=""
              isItemLocked={MODEL_ITEM_NEVER_LOCKED}
              onValueChange={setModel}
              tooltipTitle={t("settings.personas.fieldModel")}
              contentSide="top"
              contentAlign="start"
              focusSelectorOnClose={null}
              triggerClassName="h-8 w-fit max-w-72 min-w-0 justify-between rounded-lg border border-input-border bg-input px-3 py-1.5 text-foreground hover:border-input-border-hover hover:bg-input focus-visible:border-input-border-focused focus-visible:bg-input-focused"
              triggerLabelClassName="inline-flex min-w-0 truncate text-start"
              disabled={modelSelectionRead.state.status !== "ready"}
            />
            <span className="text-muted-foreground text-ui-xs">
              {t("settings.personas.fieldModelHint")}
            </span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-ui-base font-medium">{t("settings.personas.fieldPrompt")}</span>
            <Textarea
              rows={8}
              className="max-h-[42vh]"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <span className="text-muted-foreground text-ui-xs">
              {t("settings.personas.fieldPromptHint")}
            </span>
          </label>
        </div>
        <DialogFooter className="shrink-0 pt-3">
          <SettingsFormActions>
            <Button size="lg" onClick={() => void handleSave()} disabled={!canSave}>
              {t("settings.personas.save")}
            </Button>
            <Button variant="ghost" size="lg" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          </SettingsFormActions>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
