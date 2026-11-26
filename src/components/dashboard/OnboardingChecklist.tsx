"use client";

import Link from "next/link";
import { useState } from "react";
import {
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
  readonly firstTransferSent: boolean;
  readonly dismissed: boolean;
}

export function OnboardingChecklist({
  initialStatus,
}: {
  initialStatus: OnboardingChecklistStatus;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [busy, setBusy] = useState(false);

  const allComplete =
    status.emergencyKitSaved &&
    status.passkeyEnrolled &&
    status.firstTransferSent;

  if (status.dismissed || allComplete) {
    return null;
  }

  const completedCount = [
    status.emergencyKitSaved,
    status.passkeyEnrolled,
    status.firstTransferSent,
  ].filter(Boolean).length;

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
    <Card className="border-accent/25 bg-surface">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-accent">
            Getting started · {completedCount} of 3 complete
          </p>
          <CardTitle>Secure your zero-knowledge workspace</CardTitle>
          <CardDescription>
            Complete these three quick steps so you never lose access and can
            unlock your vault with a single touch.
          </CardDescription>
        </div>
        <button
          type="button"
          aria-label="Dismiss getting started checklist"
          disabled={busy}
          onClick={() => void handleDismiss()}
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-subtle hover:text-fg"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </CardHeader>

      <CardContent className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col justify-between rounded-xl border border-border bg-canvas p-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-fg">
              <CheckCircleIcon
                className={`h-4 w-4 shrink-0 ${
                  status.emergencyKitSaved ? "text-success" : "text-muted"
                }`}
              />
              <span>Save Emergency Kit</span>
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

        <div className="flex flex-col justify-between rounded-xl border border-border bg-canvas p-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-fg">
              <CheckCircleIcon
                className={`h-4 w-4 shrink-0 ${
                  status.passkeyEnrolled ? "text-success" : "text-muted"
                }`}
              />
              <span>Enable Passkey / Touch ID</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
              Sign in and unlock your vault keys with biometrics or hardware
              keys.
            </p>
          </div>
          <div className="mt-3">
            <Link
              href="/app/settings?tab=passkeys"
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              {status.passkeyEnrolled ? "Manage Passkeys" : "Add Passkey"}
            </Link>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-border bg-canvas p-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-fg">
              <CheckCircleIcon
                className={`h-4 w-4 shrink-0 ${
                  status.firstTransferSent ? "text-success" : "text-muted"
                }`}
              />
              <span>Send First Encrypted Transfer</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
              Encrypt a file or note in your browser with auto-shredding rules.
            </p>
          </div>
          <div className="mt-3">
            <Link
              href="/app/send"
              className={buttonStyles({
                variant: status.firstTransferSent ? "secondary" : "primary",
                size: "sm",
              })}
            >
              {status.firstTransferSent ? "Send another" : "New Transfer"}
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
