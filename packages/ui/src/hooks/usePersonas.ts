import { useEffect } from "react";
import { useServices } from "./useServices.js";
import { usePersonasStore } from "@/store/personasStore.js";

/** 读取角色列表（全局缓存，首次挂载时加载）。 */
export function usePersonas() {
  const { personasService } = useServices();
  const personas = usePersonasStore((s) => s.personas);
  const defaultPersonaId = usePersonasStore((s) => s.defaultPersonaId);
  const loading = usePersonasStore((s) => s.loading);
  const error = usePersonasStore((s) => s.error);
  const operatingPersonaId = usePersonasStore((s) => s.operatingPersonaId);
  const ensureLoaded = usePersonasStore((s) => s.ensureLoaded);

  useEffect(() => {
    if (personasService) void ensureLoaded(personasService);
  }, [personasService, ensureLoaded]);

  return { personas, defaultPersonaId, loading, error, operatingPersonaId };
}
