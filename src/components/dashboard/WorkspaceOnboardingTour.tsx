"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRightIcon,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CheckCircleIcon,
} from "@/components/ui";
import {
  advanceOptionalStep,
  advanceRequiredStep,
  canDismissTour,
  OPTIONAL_TOUR_STEPS,
  REQUIRED_TOUR_STEPS,
  type TourPhase,
  type TourTone,
} from "@/lib/onboarding/tour";

const HIGHLIGHT_TONE_CLASSES: Record<
  TourTone,
  { card: string; label: string }
> = {
  accent: {
    card: "border-accent/25 bg-accent-soft/45",
    label: "text-accent",
  },
  sage: {
    card: "border-sage/30 bg-sage-soft/55",
    label: "text-sage-fg",
  },
  info: {
    card: "border-info/30 bg-info-soft/55",
    label: "text-info-fg",
  },
  bronze: {
    card: "border-bronze/30 bg-bronze-soft/55",
    label: "text-bronze-fg",
  },
};

export interface WorkspaceOnboardingTourProps {
  readonly initialCompleted: boolean;
  readonly onTourCompleted?: () => void;
}

export function WorkspaceOnboardingTour({
  initialCompleted,
  onTourCompleted,
}: WorkspaceOnboardingTourProps) {
  const [phase, setPhase] = useState<TourPhase>(() =>
    initialCompleted ? "completed" : "required",
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);

  if (phase === "completed") {
    return null;
  }

  const allowDismiss = canDismissTour(phase);

  async function persistAndFinishTour() {
    if (saving) return;
    setSaving(true);
    try {
      await fetch("/api/account/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tour_completed: true }),
      }).catch(() => undefined);
    } finally {
      setSaving(false);
      setPhase("completed");
      onTourCompleted?.();
    }
  }

  if (phase === "checkpoint") {
    return (
      <Card className="gw-animate-panel border-accent/35 bg-surface shadow-sm">
        <CardHeader className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="sage" size="sm">
                Part 1 complete
              </Badge>
              <span className="text-xs font-medium text-muted">
                Essentials covered
              </span>
            </div>
            <CardTitle>Essentials complete. Want to see advanced tips?</CardTitle>
            <p className="max-w-2xl text-sm leading-relaxed text-fg-secondary">
              You now know the essentials to send files, collect client documents,
              and manage auto-delete timers. Continue for 3 optional tips covering
              passcodes, branded checklists, and automations, or dismiss this tour
              and jump straight in.
            </p>
          </div>
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sage-soft text-sage-fg">
            <CheckCircleIcon className="h-5 w-5" />
          </span>
        </CardHeader>

        <CardContent className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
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
              disabled={saving}
              onClick={() => void persistAndFinishTour()}
            >
              Dismiss tour
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={saving}
              onClick={() => {
                setPhase("optional");
                setStepIndex(0);
              }}
              rightIcon={<ArrowRightIcon className="h-3.5 w-3.5" />}
            >
              Continue tour (3 more tips)
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const activeList =
    phase === "required" ? REQUIRED_TOUR_STEPS : OPTIONAL_TOUR_STEPS;
  const activeStep = activeList[stepIndex] ?? activeList[0]!;
  const totalInSection = activeList.length;
  const isLastStep = stepIndex === totalInSection - 1;

  function handleNext() {
    if (phase === "required") {
      const next = advanceRequiredStep(stepIndex);
      setPhase(next.phase);
      setStepIndex(next.stepIndex);
      return;
    }
    const next = advanceOptionalStep(stepIndex);
    if (next.phase === "completed") {
      void persistAndFinishTour();
      return;
    }
    setPhase(next.phase);
    setStepIndex(next.stepIndex);
  }

  function handleBack() {
    if (stepIndex > 0) {
      setStepIndex((prev) => prev - 1);
      return;
    }
    if (phase === "optional") {
      setPhase("checkpoint");
      setStepIndex(0);
    }
  }

  return (
    <Card
      aria-label="New account workspace tour"
      className="gw-animate-panel border-accent/35 bg-surface shadow-sm"
    >
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={phase === "required" ? "accent" : "neutral"}
              size="sm"
            >
              {phase === "required" ? "Part 1 · Required" : "Part 2 · Optional"}
            </Badge>
            <span className="text-xs font-medium text-muted">
              Step {stepIndex + 1} of {totalInSection}
            </span>
          </div>
          {allowDismiss && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={saving}
              disabled={saving}
              onClick={() => void persistAndFinishTour()}
            >
              Dismiss tour
            </Button>
          )}
        </div>

        <div
          className="flex gap-1.5"
          aria-hidden="true"
        >
          {activeList.map((item, idx) => (
            <span
              key={item.id}
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                idx <= stepIndex ? "bg-accent" : "bg-border"
              }`}
            />
          ))}
        </div>

        <div className="space-y-1">
          <CardTitle>{activeStep.title}</CardTitle>
          <p className="text-sm leading-relaxed text-fg-secondary">
            {activeStep.summary}
          </p>
        </div>
      </CardHeader>

      <CardContent className="mt-4 space-y-4">
        {activeStep.highlights && (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {activeStep.highlights.map((item) => {
              const tone = HIGHLIGHT_TONE_CLASSES[item.tone];
              return (
                <div
                  key={item.label}
                  className={`rounded-xl border p-3.5 text-xs ${tone.card}`}
                >
                  <p className={`font-semibold ${tone.label}`}>{item.label}</p>
                  <p className="mt-1 leading-relaxed text-fg-secondary">
                    {item.detail}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        <ul className="space-y-2 rounded-xl border border-border bg-canvas p-4 text-xs leading-relaxed text-fg-secondary">
          {activeStep.bullets.map((bullet) => (
            <li key={bullet} className="flex items-start gap-2">
              <CheckCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
              <span>{bullet}</span>
            </li>
          ))}
        </ul>

        {(activeStep.cta || activeStep.secondaryCta) && (
          <div className="flex flex-wrap items-center gap-2">
            {activeStep.cta && (
              <Link
                href={activeStep.cta.href}
                className={buttonStyles({ variant: "secondary", size: "sm" })}
              >
                {activeStep.cta.label}
              </Link>
            )}
            {activeStep.secondaryCta && (
              <Link
                href={activeStep.secondaryCta.href}
                className={buttonStyles({ variant: "ghost", size: "sm" })}
              >
                {activeStep.secondaryCta.label}
              </Link>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <div className="text-xs text-muted">
            {phase === "required"
              ? "Complete Part 1 to continue or dismiss the tour."
              : "Optional walkthrough. Dismiss anytime."}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(stepIndex > 0 || phase === "optional") && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={handleBack}
              >
                Back
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={saving}
              disabled={saving}
              onClick={handleNext}
              rightIcon={<ArrowRightIcon className="h-3.5 w-3.5" />}
            >
              {phase === "required"
                ? isLastStep
                  ? "Complete essentials"
                  : "Next"
                : isLastStep
                  ? "Finish tour"
                  : "Next tip"}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
