"use client";

import { useState } from "react";
import { BetaFeedbackModal } from "@/components/shared/BetaFeedbackModal";
import { ArrowRightIcon, Badge, MailIcon } from "@/components/ui";

export interface BetaFeedbackCardProps {
  readonly defaultEmail?: string;
  readonly pagePath?: string | null;
}

export function BetaFeedbackCard({
  defaultEmail = "",
  pagePath = "/app",
}: BetaFeedbackCardProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group flex w-full cursor-pointer flex-col items-start justify-between gap-4 rounded-2xl border border-border bg-surface p-5 text-left transition-all hover:border-accent/40 hover:bg-surface-subtle/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent gw-shadow-card sm:flex-row sm:items-center"
      >
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <MailIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-sm font-semibold text-fg sm:text-base">
                Help shape Gateward during Free Open Beta
              </span>
              <Badge variant="accent" size="sm">
                Beta
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-fg-secondary">
              Found a rough edge, mobile issue, or missing workflow? Click anywhere
              on this card to send quick feedback directly to our team.
            </p>
          </div>
        </div>

        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-canvas px-3.5 py-2 text-xs font-semibold text-accent transition-colors group-hover:border-accent/40 group-hover:bg-accent-soft/50">
          <span>Share feedback</span>
          <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </button>

      <BetaFeedbackModal
        isOpen={open}
        onClose={() => setOpen(false)}
        defaultEmail={defaultEmail}
        pagePath={pagePath}
      />
    </>
  );
}
