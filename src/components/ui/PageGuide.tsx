"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRightIcon,
  ChevronRightIcon,
  HelpCircleIcon,
} from "@/components/ui/icons";

export interface PageGuideStep {
  readonly title: string;
  readonly detail: string;
}

export interface PageGuideLink {
  readonly label: string;
  readonly href: string;
}

export interface PageGuideProps {
  readonly storageKey: string;
  readonly title?: string;
  readonly summary: string;
  readonly steps: readonly PageGuideStep[];
  readonly compareNote?: string;
  readonly compareLinks?: readonly PageGuideLink[];
  readonly defaultOpen?: boolean;
}

const STORAGE_PREFIX = "gw_guide:";

export function PageGuide({
  storageKey,
  title = "How this works",
  summary,
  steps,
  compareNote,
  compareLinks = [],
  defaultOpen = false,
}: PageGuideProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const hasToggledRef = useRef(false);

  useEffect(() => {
    if (hasToggledRef.current || typeof window === "undefined") {
      return;
    }
    try {
      const saved = window.localStorage.getItem(
        `${STORAGE_PREFIX}${storageKey}`,
      );
      if (saved === "open" || saved === "closed") {
        const nextOpen = saved === "open";
        queueMicrotask(() => {
          if (!hasToggledRef.current) {
            setIsOpen(nextOpen);
          }
        });
      }
    } catch {
      // Ignore unavailable storage (private browsing / restricted context).
    }
  }, [storageKey]);

  function toggleOpen(next: boolean) {
    hasToggledRef.current = true;
    setIsOpen(next);
    try {
      window.localStorage.setItem(
        `${STORAGE_PREFIX}${storageKey}`,
        next ? "open" : "closed",
      );
    } catch {
      // Ignore storage write errors cleanly.
    }
  }

  if (!isOpen) {
    return (
      <div>
        <button
          type="button"
          onClick={() => toggleOpen(true)}
          aria-expanded={false}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:bg-canvas hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <HelpCircleIcon className="h-3.5 w-3.5 text-accent" />
          <span>{title}</span>
          <ChevronRightIcon className="h-3.5 w-3.5 rotate-90 text-muted" />
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label={title}
      className="rounded-xl border border-border bg-surface p-4 gw-shadow-card sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent">
            <HelpCircleIcon className="h-3.5 w-3.5" />
            <span>{title}</span>
          </p>
          <p className="max-w-3xl text-sm leading-relaxed text-fg-secondary">
            {summary}
          </p>
        </div>
        <button
          type="button"
          onClick={() => toggleOpen(false)}
          aria-expanded={true}
          className="shrink-0 cursor-pointer rounded-md border border-border bg-canvas px-2.5 py-1 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Hide guide
        </button>
      </div>

      {steps.length > 0 && (
        <div
          className={`mt-4 grid gap-3 ${
            steps.length === 4
              ? "sm:grid-cols-2 lg:grid-cols-4"
              : steps.length === 2
                ? "sm:grid-cols-2"
                : "sm:grid-cols-3"
          }`}
        >
          {steps.map((step, idx) => (
            <div
              key={`${storageKey}-step-${idx}`}
              className="rounded-lg border border-border bg-canvas px-3.5 py-3"
            >
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold tabular-nums text-accent">
                  {idx + 1}
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold text-fg">{step.title}</p>
                  <p className="text-xs leading-relaxed text-muted">
                    {step.detail}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {(compareNote || compareLinks.length > 0) && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted">
          <span>{compareNote}</span>
          {compareLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {compareLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="inline-flex items-center gap-1 font-medium text-accent transition-colors hover:text-accent-hover"
                >
                  <span>{link.label}</span>
                  <ArrowRightIcon className="h-3 w-3" />
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
