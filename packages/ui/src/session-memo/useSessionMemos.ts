import { useCallback, useEffect, useRef, useState } from "react";
import type { ZCodeSessionMemo } from "@zcode/shared";
import type { IZCodeSessionService } from "@zcode/services";

export type SessionMemoUpdatePatch = {
  title?: string;
  description?: string;
  body?: string;
  status?: "open" | "resolved" | "superseded" | "archived";
  priority?: "high" | "medium" | "low";
  tags?: string[];
  resolution?: string;
  expectedVersion?: number;
};

export interface UseSessionMemosInput {
  service: Pick<
    IZCodeSessionService,
    "readSessionMemos" | "updateSessionMemo" | "deleteSessionMemo"
  >;
  enabled: boolean;
  sessionId: string | null;
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  /**
   * Any change triggers a debounced silent refresh. Pass the session projection
   * revision so the panel follows the same state channel as the conversation
   * instead of polling on a timer.
   */
  refreshKey?: number | string | null;
}

export function useSessionMemos({
  service,
  enabled,
  sessionId,
  workspacePath,
  workspaceIdentity,
  remoteSessionId,
  refreshKey,
}: UseSessionMemosInput) {
  const [memos, setMemos] = useState<ZCodeSessionMemo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSequence = useRef(0);
  const inFlight = useRef(false);
  const lastRefreshKey = useRef(refreshKey);

  const load = useCallback(
    async (silent: boolean) => {
      if (!sessionId) return;
      if (silent && inFlight.current) return;
      const sequence = ++requestSequence.current;
      inFlight.current = true;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const next = await service.readSessionMemos({
          sessionId,
          workspacePath,
          ...(workspaceIdentity ? { workspaceIdentity } : {}),
          ...(remoteSessionId ? { remoteSessionId } : {}),
        });
        if (sequence === requestSequence.current) {
          setMemos(next);
          if (!silent) setError(null);
        }
      } catch (cause) {
        // A background refresh failure must not flash an error over a usable list.
        if (sequence === requestSequence.current && !silent) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      } finally {
        if (sequence === requestSequence.current) {
          inFlight.current = false;
          if (!silent) setLoading(false);
        }
      }
    },
    [remoteSessionId, service, sessionId, workspaceIdentity, workspacePath],
  );

  const refresh = useCallback(async () => {
    await load(false);
  }, [load]);

  useEffect(() => {
    if (!enabled || !sessionId) return;
    void load(false);
  }, [enabled, load, sessionId]);

  useEffect(() => {
    setMemos([]);
    setError(null);
  }, [sessionId]);

  // Coalesce rapid projection revisions (streaming emits many) into one read.
  useEffect(() => {
    if (!enabled || !sessionId) return;
    if (lastRefreshKey.current === refreshKey) return;
    lastRefreshKey.current = refreshKey;
    const timer = window.setTimeout(() => void load(true), 250);
    return () => window.clearTimeout(timer);
  }, [enabled, load, refreshKey, sessionId]);

  // Catch writes that landed while the window was in the background.
  useEffect(() => {
    if (!enabled || !sessionId) return;
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [enabled, load, sessionId]);

  const updateMemo = useCallback(
    async (id: string, patch: SessionMemoUpdatePatch): Promise<ZCodeSessionMemo> => {
      if (!sessionId) throw new Error("No active session");
      const memo = await service.updateSessionMemo({
        id,
        sessionId,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
        ...patch,
      });
      // Invalidate any read that started before this mutation; its response is stale.
      requestSequence.current += 1;
      inFlight.current = false;
      setMemos((current) => current.map((item) => (item.id === memo.id ? memo : item)));
      return memo;
    },
    [remoteSessionId, service, sessionId, workspaceIdentity, workspacePath],
  );

  const deleteMemo = useCallback(
    async (id: string, expectedVersion?: number): Promise<boolean> => {
      if (!sessionId) return false;
      const result = await service.deleteSessionMemo({
        id,
        sessionId,
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
        ...(remoteSessionId ? { remoteSessionId } : {}),
        ...(expectedVersion ? { expectedVersion } : {}),
      });
      if (result.deleted) {
        requestSequence.current += 1;
        inFlight.current = false;
        setMemos((current) => current.filter((item) => item.id !== id));
      }
      return result.deleted;
    },
    [remoteSessionId, service, sessionId, workspaceIdentity, workspacePath],
  );

  return {
    deleteMemo,
    error,
    loading,
    memos,
    refresh,
    updateMemo,
  };
}