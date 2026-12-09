"use client";

import { useEffect, useRef, useState } from "react";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/Button";
import { CheckIcon, CopyIcon } from "@/components/ui/icons";
import { useClipboardAutoClear } from "@/components/shared/useClipboardAutoClear";

export interface CopyButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  sensitive?: boolean;
  autoClearSeconds?: number;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  onCopied?: () => void;
  onError?: (message: string) => void;
}

export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  sensitive = false,
  autoClearSeconds = 30,
  variant = "secondary",
  size = "sm",
  className = "",
  onCopied,
  onError,
}: CopyButtonProps) {
  const {
    status,
    secondsLeft,
    copyWithAutoClear,
    clearNow,
  } = useClipboardAutoClear(autoClearSeconds);
  const [simpleCopied, setSimpleCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    if (sensitive) {
      const ok = await copyWithAutoClear(value);
      if (ok) {
        onCopied?.();
      } else {
        onError?.(
          "Clipboard access was blocked by your browser. Select and copy manually.",
        );
      }
      return;
    }

    try {
      await navigator.clipboard.writeText(value);
      setSimpleCopied(true);
      onCopied?.();
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setSimpleCopied(false);
      }, 2000);
    } catch {
      onError?.(
        "Clipboard access was blocked by your browser. Select and copy manually.",
      );
    }
  }

  const showCopied = sensitive ? status === "counting" : simpleCopied;

  return (
    <div className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      <Button
        type="button"
        variant={variant}
        size={size}
        onClick={handleCopy}
        leftIcon={
          showCopied ? (
            <CheckIcon className="h-3.5 w-3.5 text-accent" />
          ) : (
            <CopyIcon className="h-3.5 w-3.5" />
          )
        }
      >
        {showCopied ? copiedLabel : label}
      </Button>

      {!sensitive && (
        <span className="sr-only" role="status" aria-live="polite">
          {showCopied ? copiedLabel : ""}
        </span>
      )}

      {sensitive && status === "counting" && (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-2 rounded border border-accent/40 bg-accent/10 px-2 py-1 font-sans text-[11px] tabular-nums text-accent"
        >
          <span>Clearing in {secondsLeft}s</span>
          <button
            type="button"
            onClick={() => void clearNow()}
            className="cursor-pointer rounded border border-accent/40 bg-surface px-1.5 py-0.5 text-[10px] text-fg hover:border-accent"
          >
            Clear Now
          </button>
        </span>
      )}

      {sensitive && status === "cleared" && (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex rounded border border-border bg-elevated px-2 py-1 font-sans text-[11px] text-muted"
        >
          Clipboard cleared
        </span>
      )}

      {sensitive && status === "focus_blocked" && (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-2 rounded border border-warning/40 bg-warning/10 px-2 py-1 font-sans text-[11px] text-warning-fg"
        >
          <span>Focus window to wipe clipboard</span>
          <button
            type="button"
            onClick={() => void clearNow()}
            className="cursor-pointer rounded border border-warning/40 bg-surface px-1.5 py-0.5 text-[10px] text-fg hover:border-warning"
          >
            Clear Now
          </button>
        </span>
      )}
    </div>
  );
}
