"use client";

import { useCallback, useEffect, useState } from "react";

export interface ActiveSessionItem {
  id: string;
  userAgentFamily: string;
  ipHashPrefix: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export function useActiveSessions(enabled: boolean) {
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [sessionsFetchedAtMs, setSessionsFetchedAtMs] = useState<number>(0);
  const [loadingSessions, setLoadingSessions] = useState(enabled);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string | null>(null);
  const [busySessionAction, setBusySessionAction] = useState<string | null>(
    null,
  );

  const refreshSessions = useCallback(async () => {
    const res = await fetch("/api/auth/sessions", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("Could not load active sessions.");
    }
    const data = (await res.json()) as {
      serverNowMs?: number;
      sessions: ActiveSessionItem[];
    };
    setSessions(data.sessions);
    if (typeof data.serverNowMs === "number") {
      setSessionsFetchedAtMs(data.serverNowMs);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/sessions", { cache: "no-store" });
        if (!res.ok) {
          throw new Error("Could not load active sessions.");
        }
        const data = (await res.json()) as {
          serverNowMs?: number;
          sessions: ActiveSessionItem[];
        };
        if (!active) return;
        setSessions(data.sessions);
        if (typeof data.serverNowMs === "number") {
          setSessionsFetchedAtMs(data.serverNowMs);
        }
        setSessionError(null);
      } catch (err) {
        if (!active) return;
        setSessionError(
          err instanceof Error ? err.message : "Failed to load sessions.",
        );
      } finally {
        if (active) setLoadingSessions(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [enabled]);

  async function handleRevokeSession(sessionId: string) {
    setBusySessionAction(sessionId);
    setSessionError(null);
    setSessionStatus(null);
    try {
      const res = await fetch(`/api/auth/sessions/${sessionId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to revoke session.");
      }
      await refreshSessions();
      setSessionStatus("Device signed out.");
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : "Failed to sign out device.",
      );
    } finally {
      setBusySessionAction(null);
    }
  }

  async function handleRevokeOtherSessions() {
    setBusySessionAction("revoke-others");
    setSessionError(null);
    setSessionStatus(null);
    try {
      const res = await fetch("/api/auth/sessions/revoke-others", {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error("Failed to sign out other devices.");
      }
      const data = (await res.json()) as { revoked_count: number };
      await refreshSessions();
      setSessionStatus(
        `Signed out ${data.revoked_count} other active device(s).`,
      );
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : "Failed to sign out other devices.",
      );
    } finally {
      setBusySessionAction(null);
    }
  }

  return {
    sessions,
    sessionsFetchedAtMs,
    loadingSessions,
    sessionError,
    setSessionError,
    sessionStatus,
    setSessionStatus,
    busySessionAction,
    refreshSessions,
    handleRevokeSession,
    handleRevokeOtherSessions,
  };
}
