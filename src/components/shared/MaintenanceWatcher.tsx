"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AlertTriangleIcon, Badge, Button, InfoIcon } from "@/components/ui";
import type { MaintenanceScope, MaintenanceState } from "@/lib/operator/maintenance";

interface SystemStatusPayload {
  maintenance_state: MaintenanceState;
  maintenance_scope?: MaintenanceScope;
  maintenance_starts_at: string | null;
  maintenance_ends_at?: string | null;
  maintenance_message: string | null;
  server_now: string;
  workspace_writes_paused?: boolean;
  is_operator: boolean;
  is_sandbox: boolean;
}

function formatMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatUtcShort(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return `${new Date(ms).toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function isMaintenanceExemptBrowserPath(pathname: string): boolean {
  return (
    pathname === "/status" ||
    pathname.startsWith("/status/") ||
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/recovery" ||
    pathname.startsWith("/recovery/") ||
    pathname === "/reset-password" ||
    pathname.startsWith("/reset-password/") ||
    pathname === "/operator" ||
    pathname.startsWith("/operator/")
  );
}

function isPathLockedByScope(
  pathname: string,
  scope: MaintenanceScope,
): boolean {
  if (isMaintenanceExemptBrowserPath(pathname)) {
    return false;
  }
  if (scope === "read_only") {
    return false;
  }
  if (scope === "workspace_only") {
    return pathname === "/app" || pathname.startsWith("/app/");
  }
  return true;
}

export function MaintenanceWatcher() {
  const [status, setStatus] = useState<SystemStatusPayload | null>(null);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [exitingSandbox, setExitingSandbox] = useState(false);
  const clockOffsetRef = useRef(0);
  const reloadedRef = useRef(false);

  useEffect(() => {
    let active = true;

    function triggerHardReloadOnce() {
      if (reloadedRef.current) return;
      reloadedRef.current = true;
      window.location.reload();
    }

    function computeRemaining(payload: SystemStatusPayload): number | null {
      if (payload.maintenance_state !== "countdown" || !payload.maintenance_starts_at) {
        return null;
      }
      const startsMs = Date.parse(payload.maintenance_starts_at);
      if (!Number.isFinite(startsMs)) return 0;
      const adjustedNow = Date.now() + clockOffsetRef.current;
      return Math.max(0, Math.ceil((startsMs - adjustedNow) / 1000));
    }

    async function pollStatus() {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      try {
        const res = await fetch("/api/system/status", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as
          | SystemStatusPayload
          | null;
        if (!active || !data) return;

        const serverMs = Date.parse(data.server_now);
        if (Number.isFinite(serverMs)) {
          clockOffsetRef.current = serverMs - Date.now();
        }

        const currentPathname =
          typeof window !== "undefined" ? window.location.pathname : "/";
        const scope = data.maintenance_scope ?? "full";
        const shouldEnforce =
          (!data.is_operator || data.is_sandbox) &&
          isPathLockedByScope(currentPathname, scope);
        if (shouldEnforce && data.maintenance_state === "active") {
          triggerHardReloadOnce();
          return;
        }

        setStatus(data);
        setRemainingSec(computeRemaining(data));
      } catch {
        // Ignore transient network errors without disturbing user state
      }
    }

    void pollStatus();

    const pollTimer = window.setInterval(() => {
      void pollStatus();
    }, 3_000);

    function handleVisibility() {
      if (document.visibilityState === "visible") {
        void pollStatus();
      }
    }

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!status || status.maintenance_state !== "countdown") {
      return;
    }
    const shouldEnforce = !status.is_operator || status.is_sandbox;
    if (!shouldEnforce) {
      return;
    }

    const tick = window.setInterval(() => {
      if (!status.maintenance_starts_at) return;
      const startsMs = Date.parse(status.maintenance_starts_at);
      if (!Number.isFinite(startsMs)) return;
      const adjustedNow = Date.now() + clockOffsetRef.current;
      const nextRemaining = Math.max(
        0,
        Math.ceil((startsMs - adjustedNow) / 1000),
      );
      setRemainingSec(nextRemaining);
      if (nextRemaining <= 0 && !reloadedRef.current) {
        const currentPathname =
          typeof window !== "undefined" ? window.location.pathname : "/";
        const scope = status.maintenance_scope ?? "full";
        if (isPathLockedByScope(currentPathname, scope)) {
          reloadedRef.current = true;
          window.location.reload();
        }
      }
    }, 1_000);

    return () => {
      window.clearInterval(tick);
    };
  }, [status]);

  if (!status || (status.is_operator && !status.is_sandbox)) {
    return null;
  }

  async function handleExitSandbox() {
    setExitingSandbox(true);
    try {
      await fetch("/api/operator/sandbox/exit", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      window.location.reload();
    } catch {
      // Ignore transient network failures cleanly; operator can retry.
    } finally {
      setExitingSandbox(false);
    }
  }

  const scope = status.maintenance_scope ?? "full";
  const etaUtc = formatUtcShort(status.maintenance_ends_at);
  const startUtc = formatUtcShort(status.maintenance_starts_at);

  if (status.maintenance_state === "active" && scope === "read_only") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="relative z-30 w-full border-b border-warning/40 bg-warning-soft text-warning-fg shadow-xs"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangleIcon className="h-4 w-4 shrink-0" />
            {status.is_sandbox && (
              <Badge variant="warning">
                SANDBOX PREVIEW — Only visible to you
              </Badge>
            )}
            <span className="font-semibold">Read-only maintenance in progress.</span>
            <span>
              Viewing and downloading existing links remain available; new uploads and changes are paused.
            </span>
            {etaUtc && (
              <span className="font-mono text-[11px]">
                ETA: {etaUtc}
              </span>
            )}
          </div>
          {status.is_sandbox && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={exitingSandbox}
              onClick={() => void handleExitSandbox()}
            >
              Exit Sandbox
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (status.maintenance_state === "scheduled") {
    const onWorkspace =
      typeof window !== "undefined" &&
      (window.location.pathname === "/app" ||
        window.location.pathname.startsWith("/app/"));
    if (!onWorkspace && !status.is_sandbox) {
      return null;
    }

    return (
      <div
        role="status"
        aria-live="polite"
        className="w-full border-b border-accent/25 bg-accent-soft text-accent"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <InfoIcon className="h-4 w-4 shrink-0" />
            {status.is_sandbox && (
              <Badge variant="warning">
                SANDBOX PREVIEW — Only visible to you
              </Badge>
            )}
            <span className="font-semibold">
              Planned maintenance{" "}
              {startUtc ? (
                <>
                  at <span className="font-mono">{startUtc}</span>
                </>
              ) : (
                "scheduled"
              )}
              .
            </span>
            {status.maintenance_message && (
              <span>{status.maintenance_message}</span>
            )}
            <Link
              href="/status"
              className="font-semibold underline underline-offset-2"
            >
              System status
            </Link>
          </div>
          {status.is_sandbox && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={exitingSandbox}
              onClick={() => void handleExitSandbox()}
            >
              Exit Sandbox
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (status.maintenance_state !== "countdown") {
    return null;
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="relative z-30 w-full border-b border-danger/40 bg-danger text-white shadow-md"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <AlertTriangleIcon className="h-4 w-4 shrink-0" />
          {status.is_sandbox && (
            <Badge variant="warning">
              SANDBOX PREVIEW — Only visible to you
            </Badge>
          )}
          <span className="font-semibold">
            {scope === "read_only"
              ? "Read-only maintenance"
              : scope === "workspace_only"
                ? "Workspace maintenance"
                : "Scheduled maintenance"}{" "}
            starts in{" "}
            <span className="font-mono">
              {formatMmSs(remainingSec ?? 30)}
            </span>
          </span>
          <span className="opacity-95">
            {status.maintenance_message ||
              "Finish any active transfers or save your work now."}
          </span>
          {etaUtc && (
            <span className="font-mono opacity-90">ETA: {etaUtc}</span>
          )}
        </div>

        {status.is_sandbox && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={exitingSandbox}
            onClick={() => void handleExitSandbox()}
            className="border-white/40 bg-white/15 text-white hover:border-white/60 hover:bg-white/25 hover:text-white"
          >
            Exit Sandbox
          </Button>
        )}
      </div>
    </div>
  );
}
