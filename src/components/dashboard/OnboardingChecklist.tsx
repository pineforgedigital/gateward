"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CheckCircleIcon,
  CloseIcon,
} from "@/components/ui";

export interface OnboardingChecklistStatus {
  readonly emergencyKitSaved: boolean;
  readonly passkeyEnrolled: boolean;
  readonly totpEnabled?: boolean;
  readonly firstTransferSent: boolean;
  readonly dismissed: boolean;
  readonly tourCompleted?: boolean;
}

export function OnboardingChecklist({
  initialStatus,
  onReplayTour,
}: {
  initialStatus: OnboardingChecklistStatus;
  onReplayTour?: () => void;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [busy, setBusy] = useState(false);

  const mfaEnrolled = status.passkeyEnrolled || Boolean(status.totpEnabled);

  const allComplete =
    status.emergencyKitSaved &&
    mfaEnrolled &&
    status.firstTransferSent;

  if (status.dismissed || allComplete) {
    return null;
  }

  const completedCount = [
    status.emergencyKitSaved,
    mfaEnrolled,
    status.firstTransferSent,
  ].filter(Boolean).length;

  const nextStepKey = !status.emergencyKitSaved
    ? "kit"
    : !mfaEnrolled
      ? "passkey"
      : "transfer";

  async function handleDismiss() {
    setBusy(true);
    setStatus((prev) => ({ ...prev, dismissed: true }));
    await fetch("/api/account/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ onboarding_dismissed: true }),
    }).catch(() => undefined);
    setBusy(false);
  }

  async function handleMarkKitSaved() {
    setBusy(true);
    const res = await fetch("/api/account/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mark_emergency_kit_saved: true }),
    }).catch(() => null);
    if (res?.ok) {
      setStatus((prev) => ({ ...prev, emergencyKitSaved: true }));
    }
    setBusy(false);
  }

  return (
    <Card className="gw-animate-panel border-border bg-surface">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-accent">
              Getting started
            </span>
            <span className="text-xs tabular-nums text-muted">
              {completedCount} of 3 complete
            </span>
          </div>
          <CardTitle>Secure your zero-knowledge workspace</CardTitle>
          <CardDescription>
            Complete these three quick steps so you never lose access and can
            unlock your vault with a single touch.
          </CardDescription>
          <progress
            className="gw-progress mt-2 max-w-xs"
            value={completedCount}
            max={3}
            aria-label="Onboarding setup progress"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {onReplayTour && initialStatus.tourCompleted && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onReplayTour}
            >
              Replay tour
            </Button>
          )}
          <button
            type="button"
            aria-label="Dismiss getting started checklist"
            disabled={busy}
            onClick={() => void handleDismiss()}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-subtle hover:text-fg"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </CardHeader>

      <CardContent className="mt-4 space-y-4">
        <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-3">
          <div
            className={`flex flex-col justify-between p-4 ${
              nextStepKey === "kit" ? "bg-accent-soft/25" : "bg-surface"
            }`}
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-fg">
                  <CheckCircleIcon
                    className={`h-4 w-4 shrink-0 ${
                      status.emergencyKitSaved ? "text-success" : "text-muted"
                    }`}
                  />
                  <span>Save Emergency Kit</span>
                </div>
                {nextStepKey === "kit" && (
                  <Badge variant="accent" size="sm">
                    Next step
                  </Badge>
                )}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                Back up your 256-bit Recovery Key offline or print a fresh copy.
              </p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/app/settings?tab=security"
                className={buttonStyles({ variant: "secondary", size: "sm" })}
              >
                {status.emergencyKitSaved ? "View options" : "Open Recovery Kit"}
              </Link>
              {!status.emergencyKitSaved && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleMarkKitSaved()}
                >
                  Already saved
                </Button>
              )}
            </div>
          </div>

          <div
            className={`flex flex-col justify-between p-4 ${
              nextStepKey === "passkey" ? "bg-accent-soft/25" : "bg-surface"
            }`}
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-fg">
                  <CheckCircleIcon
                    className={`h-4 w-4 shrink-0 ${
                      mfaEnrolled ? "text-success" : "text-muted"
                    }`}
                  />
                  <span>Enable Passkey or Authenticator</span>
                </div>
                {nextStepKey === "passkey" && (
                  <Badge variant="accent" size="sm">
                    Next step
                  </Badge>
                )}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                Protect sign-in and unlock your vault quickly with biometrics,
                hardware keys, or an authenticator app.
              </p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/app/settings?tab=passkeys"
                className={buttonStyles({ variant: "secondary", size: "sm" })}
              >
                {status.passkeyEnrolled ? "Manage Passkeys" : "Add Passkey"}
              </Link>
              <Link
                href="/app/settings?tab=security"
                className={buttonStyles({ variant: "ghost", size: "sm" })}
              >
                {status.totpEnabled ? "MFA active" : "Set up Authenticator"}
              </Link>
            </div>
          </div>

          <div
            className={`flex flex-col justify-between p-4 ${
              nextStepKey === "transfer" ? "bg-accent-soft/25" : "bg-surface"
            }`}
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-fg">
                  <CheckCircleIcon
                    className={`h-4 w-4 shrink-0 ${
                      status.firstTransferSent ? "text-success" : "text-muted"
                    }`}
                  />
                  <span>Send or collect your first file</span>
                </div>
                {nextStepKey === "transfer" && (
                  <Badge variant="accent" size="sm">
                    Next step
                  </Badge>
                )}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                Share an encrypted link, open a File Request, or launch a
                Client Room with auto-shredding rules.
              </p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/app/send"
                className={buttonStyles({
                  variant: status.firstTransferSent ? "secondary" : "primary",
                  size: "sm",
                })}
              >
                {status.firstTransferSent ? "Send another" : "New Transfer"}
              </Link>
              <Link
                href="/app/dropboxes"
                className={buttonStyles({ variant: "ghost", size: "sm" })}
              >
                File Requests
              </Link>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-canvas p-3.5">
          <p className="text-xs font-semibold text-fg">
            Or start in 10 seconds with another workflow
          </p>
          <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
            <Link
              href="/app/dropboxes?tab=templates"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-xs transition-colors hover:border-border-strong"
            >
              <span className="block font-semibold text-fg">
                Collect client documents
              </span>
              <span className="mt-0.5 block text-muted">
                Create a File Request checklist from a template
              </span>
            </Link>
            <Link
              href="/app/rooms"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-xs transition-colors hover:border-border-strong"
            >
              <span className="block font-semibold text-fg">
                Open a Client Room
              </span>
              <span className="mt-0.5 block text-muted">
                Two-way encrypted space for back-and-forth exchanges
              </span>
            </Link>
            <Link
              href="/app/matters"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-xs transition-colors hover:border-border-strong"
            >
              <span className="block font-semibold text-fg">
                Organize Client Folders
              </span>
              <span className="mt-0.5 block text-muted">
                Group links, File Requests, and Client Rooms under one folder
              </span>
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
