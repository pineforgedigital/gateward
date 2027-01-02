"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRightIcon,
  Badge,
  Button,
  CheckCircleIcon,
  FolderLockIcon,
  GatewardLogo,
  InboxIcon,
  KeyIcon,
  LockIcon,
  MessageSquareLockIcon,
  SendIcon,
  ShieldIcon,
  UnlockIcon,
  UsersIcon,
} from "@/components/ui";
import type { UnclaimedAssignedAccessCode } from "@/lib/operator/access-codes";
import {
  advanceOptionalStep,
  advanceRequiredStep,
  canDismissTour,
  findInteractiveStepIndexForRoute,
  OPTIONAL_TOUR_STEPS,
  REQUIRED_TOUR_STEPS,
  type TourPhase,
  type TourTone,
} from "@/lib/onboarding/tour";

const INTERACTIVE_STEP_STORAGE_KEY = "gw_interactive_tour_step";

const HIGHLIGHT_TONE_CLASSES: Record<
  TourTone,
  { iconWrap: string; label: string }
> = {
  send: {
    iconWrap: "bg-accent-soft text-accent",
    label: "text-fg",
  },
  request: {
    iconWrap: "bg-accent-soft text-accent",
    label: "text-fg",
  },
  room: {
    iconWrap: "bg-surface-subtle text-fg-secondary border border-border",
    label: "text-fg",
  },
  folder: {
    iconWrap: "bg-surface-subtle text-fg-secondary border border-border",
    label: "text-fg",
  },
};

function renderWorkflowIcon(tone: TourTone) {
  switch (tone) {
    case "send":
      return <SendIcon className="h-3.5 w-3.5" />;
    case "request":
      return <InboxIcon className="h-3.5 w-3.5" />;
    case "room":
      return <MessageSquareLockIcon className="h-3.5 w-3.5" />;
    case "folder":
      return <FolderLockIcon className="h-3.5 w-3.5" />;
  }
}

export interface WorkspaceOnboardingTourProps {
  readonly initialCompleted: boolean;
  readonly unclaimedTrialCode?: UnclaimedAssignedAccessCode | null;
  readonly onSplashOpenChange?: (isOpen: boolean) => void;
  readonly onInteractiveOpenChange?: (isOpen: boolean) => void;
  readonly onTourCompleted?: () => void;
}

export function WorkspaceOnboardingTour({
  initialCompleted,
  unclaimedTrialCode = null,
  onSplashOpenChange,
  onInteractiveOpenChange,
  onTourCompleted,
}: WorkspaceOnboardingTourProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [phase, setPhase] = useState<TourPhase>(() =>
    initialCompleted ? "completed" : "required",
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);

  // Resume Act 2 across page navigations if user started interactive walkthrough before persisting completion
  useEffect(() => {
    if (initialCompleted) {
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        const storedRaw = window.sessionStorage.getItem(
          INTERACTIVE_STEP_STORAGE_KEY,
        );
        if (storedRaw !== null) {
          const parsed = Number.parseInt(storedRaw, 10);
          if (
            Number.isFinite(parsed) &&
            parsed >= 0 &&
            parsed < OPTIONAL_TOUR_STEPS.length
          ) {
            setPhase("optional");
            setStepIndex(parsed);
          }
        }
      } catch {
        // Ignore restricted storage access
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [initialCompleted]);

  // Listen for global replay requests from Overview CTA, OnboardingChecklist, or Ctrl+K
  useEffect(() => {
    function handleReplayEvent() {
      try {
        window.sessionStorage.removeItem(INTERACTIVE_STEP_STORAGE_KEY);
      } catch {
        // Ignore storage restrictions
      }
      setPhase("required");
      setStepIndex(0);
    }
    window.addEventListener("gw:replay-tour", handleReplayEvent);
    return () => {
      window.removeEventListener("gw:replay-tour", handleReplayEvent);
    };
  }, []);

  // Notify AppShell when Act 1 frosted splash should blur/fade the underlying workspace
  useEffect(() => {
    const splashOpen = phase === "required" || phase === "checkpoint";
    onSplashOpenChange?.(splashOpen);
    return () => {
      onSplashOpenChange?.(false);
    };
  }, [phase, onSplashOpenChange]);

  // Notify AppShell when Act 2 floating dock is open so mobile main content gets bottom clearance
  useEffect(() => {
    onInteractiveOpenChange?.(phase === "optional");
    return () => {
      onInteractiveOpenChange?.(false);
    };
  }, [phase, onInteractiveOpenChange]);

  // Sync Act 2 step index when user clicks sidebar nav directly to a stop route
  useEffect(() => {
    if (phase !== "optional") {
      return;
    }
    const matchedIdx = findInteractiveStepIndexForRoute(pathname);
    if (matchedIdx < 0 || matchedIdx === stepIndex) {
      return;
    }
    const timer = window.setTimeout(() => {
      setStepIndex(matchedIdx);
      try {
        window.sessionStorage.setItem(
          INTERACTIVE_STEP_STORAGE_KEY,
          String(matchedIdx),
        );
      } catch {
        // Ignore storage restrictions
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [phase, pathname, stepIndex]);

  // Apply Indigo spotlight outline around active Act 2 target element (desktop nav or mobile page card)
  useEffect(() => {
    if (phase !== "optional") {
      return;
    }
    const activeStep =
      OPTIONAL_TOUR_STEPS[stepIndex] ?? OPTIONAL_TOUR_STEPS[0];
    if (!activeStep) {
      return;
    }

    let highlightedNodes: HTMLElement[] = [];
    let observer: MutationObserver | null = null;
    let settledTimer: number | null = null;

    function isNodeVisible(node: HTMLElement): boolean {
      if (!node.isConnected) return false;
      const rects = node.getClientRects();
      if (rects.length === 0) return false;
      const rect = rects[0];
      return Boolean(rect && rect.width > 0 && rect.height > 0);
    }

    function clearSpotlight() {
      for (const prev of highlightedNodes) {
        prev.classList.remove("gw-tour-spotlight");
      }
      highlightedNodes = [];
    }

    function applySpotlight(): boolean {
      clearSpotlight();

      const primaryNodes = Array.from(
        document.querySelectorAll<HTMLElement>(
          `[data-tour-target="${activeStep!.targetId}"]`,
        ),
      ).filter(isNodeVisible);

      const fallbackNodes =
        primaryNodes.length === 0 && activeStep!.mobileTargetId
          ? Array.from(
              document.querySelectorAll<HTMLElement>(
                `[data-tour-target="${activeStep!.mobileTargetId}"]`,
              ),
            ).filter(isNodeVisible)
          : [];

      highlightedNodes =
        primaryNodes.length > 0 ? primaryNodes : fallbackNodes;

      for (const node of highlightedNodes) {
        node.classList.add("gw-tour-spotlight");
      }
      const firstVisible = highlightedNodes[0];
      if (firstVisible && typeof firstVisible.scrollIntoView === "function") {
        firstVisible.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      return highlightedNodes.length > 0;
    }

    if (!applySpotlight() && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        if (applySpotlight()) {
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      settledTimer = window.setTimeout(() => {
        applySpotlight();
      }, 250);
    }

    const handleResize = () => {
      applySpotlight();
    };
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      observer?.disconnect();
      if (settledTimer !== null) {
        window.clearTimeout(settledTimer);
      }
      clearSpotlight();
    };
  }, [phase, stepIndex, pathname]);

  const persistAndFinishTour = useCallback(
    async (returnToOverview = false) => {
      if (saving) return;
      setSaving(true);
      try {
        try {
          window.sessionStorage.removeItem(INTERACTIVE_STEP_STORAGE_KEY);
        } catch {
          // Ignore storage restrictions
        }
        await fetch("/api/account/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tour_completed: true }),
        }).catch(() => undefined);
      } finally {
        setSaving(false);
        setPhase("completed");
        onSplashOpenChange?.(false);
        onInteractiveOpenChange?.(false);
        onTourCompleted?.();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("gw:tour-completed"));
        }
        if (returnToOverview && pathname !== "/app") {
          router.push("/app");
        }
      }
    },
    [
      saving,
      onSplashOpenChange,
      onInteractiveOpenChange,
      onTourCompleted,
      pathname,
      router,
    ],
  );

  if (phase === "completed") {
    return null;
  }

  // Act 1: Mandatory Frosted-Glass Welcome Splash + Checkpoint
  if (phase === "required" || phase === "checkpoint") {
    const activeSlide =
      REQUIRED_TOUR_STEPS[stepIndex] ?? REQUIRED_TOUR_STEPS[0];
    if (!activeSlide) {
      return null;
    }
    const totalIntroPages = REQUIRED_TOUR_STEPS.length + 1;
    const activeIntroPage =
      phase === "checkpoint" ? totalIntroPages : stepIndex + 1;
    const progressPct = Math.round((activeIntroPage / totalIntroPages) * 100);

    return (
      <div
        data-testid="welcome-tour-splash"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-splash-title"
        className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/60 p-4 backdrop-blur-xs"
      >
        <div className="gw-animate-panel max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border bg-surface p-6 text-fg gw-shadow-elevated sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <GatewardLogo className="h-6 w-6 shrink-0" />
              <span className="font-display text-sm font-semibold tracking-tight text-fg">
                Gateward
              </span>
            </div>
            <span className="text-xs font-medium tabular-nums text-muted">
              {activeIntroPage} / {totalIntroPages}
            </span>
          </div>

          <div
            aria-hidden="true"
            className="mt-4 grid grid-cols-5 gap-1.5"
          >
            {Array.from({ length: totalIntroPages }).map((_, idx) => (
              <div
                key={`intro-step-${idx + 1}`}
                className={`h-1 rounded-full transition-colors ${
                  idx < activeIntroPage ? "bg-accent" : "bg-border"
                }`}
              />
            ))}
          </div>
          <span className="sr-only">Intro progress {progressPct}%</span>

          {phase === "checkpoint" ? (
            <div className="mt-7 space-y-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-accent">
                    Setup complete
                  </p>
                  <h2
                    id="welcome-splash-title"
                    className="mt-1.5 font-display text-xl font-semibold tracking-tight text-fg sm:text-2xl"
                  >
                    You&apos;re ready to go. Want a quick guided tour?
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                    Take a 60-second walkthrough across Send, File Requests,
                    Client Rooms, and Settings with live highlights, or jump
                    straight into Overview now.
                  </p>
                </div>
                <span className="mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <CheckCircleIcon className="h-4.5 w-4.5" />
                </span>
              </div>

              <p className="text-xs text-muted">
                You can replay this tour anytime from Overview or{" "}
                <kbd className="rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-fg">
                  Ctrl+K
                </kbd>
                .
              </p>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    setPhase("required");
                    setStepIndex(REQUIRED_TOUR_STEPS.length - 1);
                  }}
                >
                  Back
                </Button>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={saving}
                    loadingLabel="Opening workspace..."
                    onClick={() => void persistAndFinishTour(false)}
                  >
                    Skip to workspace
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={saving}
                    rightIcon={<ArrowRightIcon className="h-3.5 w-3.5 shrink-0" />}
                    onClick={() => {
                      setPhase("optional");
                      setStepIndex(0);
                      try {
                        window.sessionStorage.setItem(
                          INTERACTIVE_STEP_STORAGE_KEY,
                          "0",
                        );
                      } catch {
                        // Ignore storage restrictions
                      }
                      if (pathname !== "/app") {
                        router.push("/app");
                      }
                    }}
                  >
                    Start interactive tour
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-7 space-y-6">
              <div>
                <p className="text-xs font-semibold text-accent">
                  {activeSlide.eyebrow}
                </p>
                <h2
                  id="welcome-splash-title"
                  className="mt-1.5 font-display text-xl font-semibold tracking-tight text-fg sm:text-2xl"
                >
                  {activeSlide.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {activeSlide.summary}
                </p>
              </div>

              {activeSlide.visualKind === "welcome" && (
                <div className="space-y-4">
                  <div className="grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-canvas sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                    <div className="p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                          <ShieldIcon className="h-3.5 w-3.5" />
                        </span>
                        <span>Private by design</span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                        Only you and your recipients can open files. Not even Gateward can read them.
                      </p>
                    </div>
                    <div className="p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                          <UsersIcon className="h-3.5 w-3.5" />
                        </span>
                        <span>Easy for clients</span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                        Clients never need an account, password, or app to view or upload files.
                      </p>
                    </div>
                    <div className="p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface-subtle text-fg-secondary">
                          <CheckCircleIcon className="h-3.5 w-3.5" />
                        </span>
                        <span>Automatic cleanup</span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                        Every link and file request deletes itself automatically on your schedule.
                      </p>
                    </div>
                  </div>

                  {unclaimedTrialCode && (
                    <div className="flex flex-col gap-3 rounded-xl border border-accent/25 bg-accent-soft/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="accent" size="sm">
                            Welcome gift
                          </Badge>
                          <p className="text-xs font-semibold text-fg">
                            Free {unclaimedTrialCode.duration_days}-day{" "}
                            {unclaimedTrialCode.plan_tier === "team"
                              ? "Team"
                              : "Pro"}{" "}
                            trial code included
                          </p>
                        </div>
                        <p className="text-xs text-fg-secondary">
                          Redeem it in one click from your Overview banner or
                          anytime in Billing.
                        </p>
                      </div>
                      <code className="shrink-0 self-start rounded-lg border border-accent/25 bg-surface px-2.5 py-1 font-mono text-xs font-semibold text-fg sm:self-center">
                        {unclaimedTrialCode.code}
                      </code>
                    </div>
                  )}
                </div>
              )}

              {activeSlide.visualKind === "encryption-flow" && (
                <div className="grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-canvas sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                        <LockIcon className="h-3.5 w-3.5" />
                      </span>
                      <span>1. Locked on your device</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                      Encrypted inside your browser before a single byte uploads.
                    </p>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                        <ShieldIcon className="h-3.5 w-3.5" />
                      </span>
                      <span>2. Private link</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                      The unlock key stays inside the link itself and is never sent to our servers.
                    </p>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface-subtle text-fg-secondary">
                        <UnlockIcon className="h-3.5 w-3.5" />
                      </span>
                      <span>3. Client opens</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                      Unlocks straight in your client&apos;s browser with no account required.
                    </p>
                  </div>
                </div>
              )}

              {activeSlide.visualKind === "vault-guide" && (
                <div className="grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-canvas sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                        <LockIcon className="h-3.5 w-3.5" />
                      </span>
                      <span>Starts locked</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                      You can still send files and create File Requests while locked. Received client uploads stay sealed until you unlock.
                    </p>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                        <UnlockIcon className="h-3.5 w-3.5" />
                      </span>
                      <span>Unlock to open files</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                      Click Unlock vault in the top bar (using your password or passkey) whenever you want to open received uploads or read private labels.
                    </p>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface-subtle text-fg-secondary">
                        <KeyIcon className="h-3.5 w-3.5" />
                      </span>
                      <span>Auto-locks &amp; expires</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                      Your Vault locks again when you close your browser, and transfers auto-delete on schedule (24 hours by default, up to 7 or 30 days).
                    </p>
                  </div>
                </div>
              )}

              {activeSlide.highlights && activeSlide.highlights.length > 0 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {activeSlide.highlights.map((item) => {
                    const cls = HIGHLIGHT_TONE_CLASSES[item.tone];
                    return (
                      <div
                        key={item.label}
                        className="rounded-xl border border-border bg-surface p-4"
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${cls.iconWrap}`}
                          >
                            {renderWorkflowIcon(item.tone)}
                          </span>
                          <p className={`text-xs font-semibold ${cls.label}`}>
                            {item.label}
                          </p>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                          {item.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}

              {activeSlide.bullets.length > 0 && (
                <ul className="divide-y divide-border/80 border-y border-border/80">
                  {activeSlide.bullets.map((bullet) => (
                    <li
                      key={bullet}
                      className="flex items-start gap-2.5 py-3 text-xs leading-relaxed text-fg-secondary sm:text-sm"
                    >
                      <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex items-center justify-between gap-3 border-t border-border pt-5">
                <div>
                  {stepIndex > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
                    >
                      Back
                    </Button>
                  )}
                </div>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  rightIcon={<ArrowRightIcon className="h-3.5 w-3.5 shrink-0" />}
                  onClick={() => {
                    const next = advanceRequiredStep(stepIndex);
                    setPhase(next.phase);
                    setStepIndex(next.stepIndex);
                  }}
                >
                  {stepIndex + 1 >= REQUIRED_TOUR_STEPS.length
                    ? "Continue"
                    : "Next"}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Act 2: Cross-page interactive walkthrough floating dock + live spotlights
  const activeInteractiveStep =
    OPTIONAL_TOUR_STEPS[stepIndex] ?? OPTIONAL_TOUR_STEPS[0];
  if (!activeInteractiveStep) {
    return null;
  }
  const allowDismiss = canDismissTour(phase);

  return (
    <aside
      aria-label="Interactive workspace tour guide"
      data-testid="interactive-tour-dock"
      data-print-hide="true"
      className="gw-animate-panel fixed inset-x-3 bottom-3 z-40 rounded-2xl border border-accent/35 bg-surface p-3.5 text-fg gw-shadow-elevated sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[24.5rem] sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <Badge variant="accent" size="sm">
          {activeInteractiveStep.eyebrow}
        </Badge>
        {allowDismiss && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => void persistAndFinishTour(false)}
          >
            Dismiss tour
          </Button>
        )}
      </div>

      <div aria-hidden="true" className="mt-2.5 grid grid-cols-5 gap-1 sm:mt-3">
        {OPTIONAL_TOUR_STEPS.map((stop, idx) => (
          <div
            key={stop.id}
            className={`h-1 rounded-full transition-colors ${
              idx <= stepIndex ? "bg-accent" : "bg-border"
            }`}
          />
        ))}
      </div>

      <h3 className="mt-2.5 font-display text-sm font-semibold tracking-tight text-fg sm:mt-3 sm:text-base">
        {activeInteractiveStep.title}
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-fg-secondary sm:mt-1.5">
        {activeInteractiveStep.summary}
      </p>
      {activeInteractiveStep.bullets[0] && (
        <p className="mt-2 rounded-lg border border-border bg-canvas px-2.5 py-1.5 text-[11px] leading-snug text-fg-secondary sm:px-3 sm:py-2">
          {activeInteractiveStep.bullets[0]}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 sm:mt-4 sm:pt-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onClick={() => {
            if (stepIndex > 0) {
              const prevIdx = stepIndex - 1;
              setStepIndex(prevIdx);
              try {
                window.sessionStorage.setItem(
                  INTERACTIVE_STEP_STORAGE_KEY,
                  String(prevIdx),
                );
              } catch {
                // Ignore storage restrictions
              }
              const prevRoute = OPTIONAL_TOUR_STEPS[prevIdx]?.route;
              if (prevRoute && prevRoute !== pathname) {
                router.push(prevRoute);
              }
            } else {
              setPhase("checkpoint");
              setStepIndex(0);
            }
          }}
        >
          Back
        </Button>

        <Button
          type="button"
          variant="primary"
          size="sm"
          loading={saving}
          loadingLabel="Finishing..."
          rightIcon={<ArrowRightIcon className="h-3.5 w-3.5 shrink-0" />}
          onClick={() => {
            const next = advanceOptionalStep(stepIndex);
            if (next.phase === "completed") {
              void persistAndFinishTour(true);
              return;
            }
            setStepIndex(next.stepIndex);
            try {
              window.sessionStorage.setItem(
                INTERACTIVE_STEP_STORAGE_KEY,
                String(next.stepIndex),
              );
            } catch {
              // Ignore storage restrictions
            }
            const nextRoute = OPTIONAL_TOUR_STEPS[next.stepIndex]?.route;
            if (nextRoute && nextRoute !== pathname) {
              router.push(nextRoute);
            }
          }}
        >
          {activeInteractiveStep.nextActionLabel}
        </Button>
      </div>
    </aside>
  );
}
