"use client";

import { useEffect, useRef, useState } from "react";

interface SectionAnchorCopyButtonProps {
  readonly sectionId: string;
  readonly label: string;
}

export function SectionAnchorCopyButton({
  sectionId,
  label,
}: SectionAnchorCopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      const targetUrl = `${window.location.origin}${window.location.pathname}#${sectionId}`;
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard write unavailable or blocked by browser permissions
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={`Copy link to ${label}`}
      title={copied ? "Section link copied" : `Copy link to ${label}`}
      data-print-hide="true"
      className={`ml-2 hidden cursor-pointer items-center rounded-md border px-2 py-0.5 align-middle text-xs font-medium transition-colors sm:inline-flex ${
        copied
          ? "border-accent/40 bg-accent-soft text-accent"
          : "border-transparent text-muted opacity-70 hover:border-border hover:bg-surface-subtle hover:text-fg hover:opacity-100"
      }`}
    >
      {copied ? "Copied" : "#"}
    </button>
  );
}
