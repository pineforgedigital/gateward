"use client";

import type { ClipboardAutoClearStatus } from "@/components/shared/useClipboardAutoClear";

interface ClipboardCountdownPillProps {
  status: ClipboardAutoClearStatus;
  secondsLeft: number;
  onClearNow: () => void;
}

export function ClipboardCountdownPill({
  status,
  secondsLeft,
  onClearNow,
}: ClipboardCountdownPillProps) {
  if (status === "idle") {
    return null;
  }

  if (status === "counting") {
    return (
      <div
        role="status"
        className="inline-flex flex-wrap items-center gap-2 rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-[11px] text-accent"
      >
        <span>Copied · Clearing clipboard in {secondsLeft}s</span>
        <button
          type="button"
          onClick={onClearNow}
          className="cursor-pointer rounded border border-accent/40 bg-surface px-1.5 py-0.5 text-[10px] text-fg hover:border-accent"
        >
          Clear Now
        </button>
      </div>
    );
  }

  if (status === "cleared") {
    return (
      <span
        role="status"
        className="inline-flex rounded border border-border bg-elevated px-2.5 py-1 font-mono text-[11px] text-muted"
      >
        Clipboard cleared
      </span>
    );
  }

  return (
    <div
      role="status"
      className="inline-flex flex-wrap items-center gap-2 rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-[11px] text-warning-fg"
    >
      <span>Focus window &amp; click Clear Now to wipe clipboard</span>
      <button
        type="button"
        onClick={onClearNow}
        className="cursor-pointer rounded border border-warning/40 bg-surface px-1.5 py-0.5 text-[10px] text-fg hover:border-warning"
      >
        Clear Now
      </button>
    </div>
  );
}
