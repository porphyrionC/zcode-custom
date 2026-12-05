import { useMemo } from "react";
import { isHiddenPersonaId } from "@zcode/shared";
import { usePersonas } from "@/hooks/usePersonas.js";
import { filterMentionItemsWithOptions } from "@/mentions/mentionSearch.js";
import type { MentionCategoryResult, MentionItem } from "@/mentions/mentionTypes.js";

/**
 * 「角色」mention 提供方（@提及成员协作）：把已启用的角色列进 @ 面板。
 * 选中后插入纯文本 `@名字`（无专用 markdown 载体）——发送时 UI 的
 * resolveMemberMentions 识别该名字，未成为成员的角色就地建成员，
 * 并把名单随 sendText 下发，由 CLI 注入模型可见注记。
 */
export function usePersonasMentionProvider(
  query: string,
  enabled: boolean,
  emptyText: string,
  title: string,
): MentionCategoryResult {
  const { personas, loading } = usePersonas();

  const allItems = useMemo<MentionItem[]>(
    () =>
      personas
        .filter(
          (persona) =>
            persona.name.trim() && persona.id !== "default" && !isHiddenPersonaId(persona.id),
        )
        .map((persona) => ({
          id: `persona:${persona.id}`,
          category: "personas",
          label: persona.name,
          description: persona.description || "",
          value: persona.name,
          markdown: `@${persona.name}`,
          keywords: [persona.name],
          data: { personaId: persona.id },
        })),
    [personas],
  );

  const items = useMemo(
    () =>
      filterMentionItemsWithOptions(allItems, query, {
        // 角色数量少且是稳定执行入口：空 query 也全部列出。
        requireQuery: false,
      }),
    [allItems, query],
  );

  return {
    items: enabled ? items : [],
    loading,
    error: null,
    emptyText,
    title,
  };
}
