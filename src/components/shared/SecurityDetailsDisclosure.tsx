"use client";

import type { ReactNode } from "react";
import { ShieldIcon } from "@/components/ui";

export interface SecurityDetailItem {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}

interface SecurityDetailsDisclosureProps {
  readonly title?: string;
  readonly summaryHint?: string;
  readonly items?: readonly SecurityDetailItem[];
  readonly children?: ReactNode;
  readonly defaultOpen?: boolean;
  readonly className?: string;
}

/**
 * Quiet, collapsible disclosure tucking cryptographic metadata (SHA-256 digests,
 * X25519 key fingerprints, transfer IDs, cipher specs) one click away from default views.
 */
export function SecurityDetailsDisclosure({
  title = "How this is protected",
  summaryHint = "Technical details",
  items = [],
  children,
  defaultOpen = false,
  className = "",
}: SecurityDetailsDisclosureProps) {
  return (
    <details
      open={defaultOpen}
      className={`group rounded-xl border border-border bg-surface-subtle/70 text-xs transition-colors open:bg-surface ${className}`.trim()}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 font-medium text-fg-secondary hover:text-fg">
        <span className="inline-flex items-center gap-2">
          <ShieldIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span>{title}</span>
        </span>
        <span className="inline-flex items-center gap-2 text-[11px] text-muted">
          <span>{summaryHint}</span>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3.5 w-3.5 transition-transform group-open:rotate-90"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </span>
      </summary>

      <div className="space-y-3 border-t border-border/80 px-4 py-3 text-fg-secondary">
        {items.length > 0 && (
          <dl className="grid gap-2.5 sm:grid-cols-2">
            {items.map((item) => (
              <div key={item.label} className="min-w-0">
                <dt className="text-[11px] font-medium text-muted">
                  {item.label}
                </dt>
                <dd
                  className={`mt-0.5 break-all text-fg ${
                    item.mono ? "font-mono text-[11px]" : "text-xs"
                  }`}
                >
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {children}
      </div>
    </details>
  );
}
