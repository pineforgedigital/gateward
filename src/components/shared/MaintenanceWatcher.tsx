"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangleIcon, Badge, Button } from "@/components/ui";

interface SystemStatusPayload {
  maintenance_state: "off" | "countdown" | "active";
  maintenance_starts_at: string | null;
  maintenance_message: string | null;
  server_now: string;
  is_operator: boolean;
  is_sandbox: boolean;
}

function formatMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function isMaintenanceExemptBrowserPath(pathname: string): boolean {
  return (
    pathname === "/status" ||
    pathname.startsWith("/status/") ||
    pathname === "/operator" ||
    pathname.startsWith("/operator/")
  );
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

        const isExemptPage =
          typeof window !== "undefined" &&
          isMaintenanceExemptBrowserPath(window.location.pathname);
        const shouldEnforce = (!data.is_operator || data.is_sandbox) && !isExemptPage;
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
        const isExemptPage =
          typeof window !== "undefined" &&
          isMaintenanceExemptBrowserPath(window.location.pathname);
        if (!isExemptPage) {
          reloadedRef.current = true;
          window.location.reload();
        }
      }
    }, 1_000);

    return () => {
      window.clearInterval(tick);
    };
  }, [status]);

  if (
    !status ||
    status.maintenance_state !== "countdown" ||
    (status.is_operator && !status.is_sandbox)
  ) {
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
    } finally {
      setExitingSandbox(false);
    }
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="sticky top-0 z-50 w-full border-b border-danger/40 bg-danger text-accent-fg shadow-md"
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
            Scheduled maintenance starts in{" "}
            <span className="font-mono">
              {formatMmSs(remainingSec ?? 30)}
            </span>
          </span>
          <span className="opacity-95">
            {status.maintenance_message ||
              "Finish any active transfers or save your work now."}
          </span>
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
