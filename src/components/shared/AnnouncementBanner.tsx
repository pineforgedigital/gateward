"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { CloseIcon } from "@/components/ui/icons";
import type { AnnouncementLevel } from "@/lib/operator/settings";

interface AnnouncementBannerProps {
  message: string | null;
  level: AnnouncementLevel;
  ctaLabel?: string | null;
  ctaHref?: string | null;
  dismissible?: boolean;
}

const LEVEL_STYLES: Record<AnnouncementLevel, string> = {
  info: "border-b border-accent/25 bg-accent-soft text-accent",
  warning: "border-b border-warning/30 bg-warning-soft text-warning-fg",
  critical: "border-b border-danger/30 bg-danger-soft text-danger-fg",
};

const BANNER_DISMISSED_EVENT = "gateward:banner-dismissed";

function resolveSafeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function subscribeToDismissedState(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(BANNER_DISMISSED_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(BANNER_DISMISSED_EVENT, onStoreChange);
  };
}

export function AnnouncementBanner({
  message,
  level,
  ctaLabel = null,
  ctaHref = null,
  dismissible,
}: AnnouncementBannerProps) {
  const text = message?.trim() ?? "";
  const canDismiss = dismissible ?? level === "info";
  const storageKey = text ? `gw_dismissed_banner:${level}:${text}` : "";

  const dismissed = useSyncExternalStore(
    subscribeToDismissedState,
    () => {
      if (!canDismiss || !storageKey || typeof window === "undefined") {
        return false;
      }
      try {
        return window.sessionStorage.getItem(storageKey) === "1";
      } catch {
        return false;
      }
    },
    () => false,
  );

  if (!text || dismissed) {
    return null;
  }

  const safeHref = resolveSafeHref(ctaHref);
  const safeLabel = ctaLabel?.trim() || (safeHref ? "Learn more" : null);

  function handleDismiss() {
    if (storageKey && typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(storageKey, "1");
        window.dispatchEvent(new Event(BANNER_DISMISSED_EVENT));
      } catch {
        // Ignore storage quota / privacy mode errors
      }
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full px-4 py-2 text-xs font-medium ${LEVEL_STYLES[level]}`}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-center gap-3">
        <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-center">
          <span>{text}</span>
          {safeHref &&
            safeLabel &&
            (safeHref.startsWith("/") ? (
              <Link
                href={safeHref}
                className="font-semibold underline underline-offset-2 hover:opacity-80"
              >
                {safeLabel}
              </Link>
            ) : (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline underline-offset-2 hover:opacity-80"
              >
                {safeLabel}
              </a>
            ))}
        </div>
        {canDismiss && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss announcement"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
