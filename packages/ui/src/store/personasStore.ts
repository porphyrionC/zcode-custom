import { create } from "zustand";
import type { PersonaListResult, PersonaMeta, PersonaUpsertInput } from "@zcode/shared";
import type { IPersonasService } from "@zcode/services";
import { logger } from "@/logger.js";

/**
 * 角色（Persona）状态：全局资源（与 workspace 无关，对标 output-style）。
 * 服务由 useServices() 提供；设置页与会话创建选择器共用同一份缓存。
 */
interface PersonasStoreState {
  personas: PersonaMeta[];
  defaultPersonaId: string;
  loading: boolean;
  error: string | null;
  /** 正在操作的角色 id（UI 操作指示）。 */
  operatingPersonaId: string | null;
  ensureLoaded: (personasService: IPersonasService) => Promise<void>;
  refresh: (personasService: IPersonasService) => Promise<void>;
  upsert: (
    input: PersonaUpsertInput,
    personasService: IPersonasService,
  ) => Promise<PersonaMeta | null>;
  remove: (id: string, personasService: IPersonasService) => Promise<void>;
}

export const usePersonasStore = create<PersonasStoreState>((set, get) => ({
  personas: [],
  defaultPersonaId: "",
  loading: false,
  error: null,
  operatingPersonaId: null,

  ensureLoaded: async (personasService) => {
    if (get().personas.length > 0 || get().loading) return;
    await get().refresh(personasService);
  },

  refresh: async (personasService) => {
    if (get().loading) return;
    set({ loading: true, error: null });
    try {
      const result: PersonaListResult = await personasService.list();
      set({
        personas: result.personas,
        defaultPersonaId: result.defaultPersonaId,
        loading: false,
      });
    } catch (error) {
      logger.warn("personas refresh failed", { error });
      set({
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },

  upsert: async (input, personasService) => {
    set({ operatingPersonaId: input.id ?? null, error: null });
    try {
      const { persona } = await personasService.upsert({ input });
      set((state) => {
        const rest = state.personas.filter((p) => p.id !== persona.id);
        return {
          personas: [...rest, persona].sort((a, b) => {
            if (a.builtIn !== b.builtIn) return a.builtIn ? -1 : 1;
            return a.name.localeCompare(b.name);
          }),
          operatingPersonaId: null,
        };
      });
      return persona;
    } catch (error) {
      logger.warn("personas upsert failed", { error });
      set({
        operatingPersonaId: null,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  },

  remove: async (id, personasService) => {
    set({ operatingPersonaId: id, error: null });
    try {
      await personasService.delete({ id });
      set((state) => ({
        personas: state.personas.filter((p) => p.id !== id),
        operatingPersonaId: null,
      }));
    } catch (error) {
      logger.warn("personas delete failed", { error });
      set({
        operatingPersonaId: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },
}));

/** 解析会话绑定显示：绑定失效 → 默认角色（不改写存储，与 services 层 resolve 同语义）。 */
export function resolveDisplayPersona(
  personas: PersonaMeta[],
  defaultPersonaId: string,
  personaId?: string,
): PersonaMeta | undefined {
  if (!personas.length) return undefined;
  const hit = personaId ? personas.find((p) => p.id === personaId) : undefined;
  if (hit) return hit;
  return personas.find((p) => p.id === defaultPersonaId) ?? personas[0];
}
