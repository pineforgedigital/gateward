"use client";

import { useState, type ReactNode } from "react";
import { ChevronRightIcon } from "@/components/ui";

export interface SentinelTechnicalItem {
  readonly label: string;
  readonly key?: string;
  readonly value: string;
  readonly mono?: boolean;
}

interface SentinelTechnicalDisclosureProps {
  readonly title?: string;
  readonly summaryHint?: string;
  readonly items?: readonly SentinelTechnicalItem[];
  readonly children?: ReactNode;
  readonly defaultOpen?: boolean;
  readonly className?: string;
}

/**
 * Collapsible Crisp Light disclosure for Sentinel raw diagnostic metrics,
 * masked identifiers, outbox payloads, and advanced scoring controls.
 */
export function SentinelTechnicalDisclosure({
  title = "Technical details",
  summaryHint = "Diagnostics",
  items = [],
  children,
  defaultOpen = false,
  className = "",
}: SentinelTechnicalDisclosureProps) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const isOpen = manualOpen ?? defaultOpen;

  return (
    <details
      open={isOpen}
      onToggle={(e) => setManualOpen(e.currentTarget.open)}
      className={`group rounded-xl border border-border bg-surface-subtle/70 text-xs transition-colors open:bg-surface ${className}`.trim()}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 font-medium text-fg-secondary hover:text-fg [&::-webkit-details-marker]:hidden">
        <span className="inline-flex min-w-0 items-center gap-2">
          <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
          <span className="truncate">{title}</span>
        </span>
        <span className="shrink-0 text-[11px] text-muted">{summaryHint}</span>
      </summary>

      <div className="space-y-3 border-t border-border/80 px-3.5 py-3 text-fg-secondary">
        {items.length > 0 && (
          <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {items.map((item) => (
              <div
                key={item.key ?? item.label}
                className="min-w-0 space-y-0.5"
              >
                <dt className="truncate text-[11px] font-medium text-muted">
                  <span>{item.label}</span>
                  {item.key && item.key !== item.label ? (
                    <span className="ml-1.5 font-mono text-[10px] text-muted/80">
                      ({item.key})
                    </span>
                  ) : null}
                </dt>
                <dd
                  className={`break-all text-fg ${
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
