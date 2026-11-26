"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertBanner,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  CheckCircleIcon,
  MailIcon,
} from "@/components/ui";

export function VerifyEmailForm() {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const hashToken = window.location.hash.replace(/^#/, "").trim();
      const queryToken =
        new URLSearchParams(window.location.search).get("token")?.trim() ?? "";
      const resolved = hashToken || queryToken;

      if (window.location.hash || window.location.search) {
        window.history.replaceState(null, "", "/verify-email");
      }

      if (!resolved) {
        setErrorMessage("No email verification token was found in this link.");
        return;
      }

      setToken(resolved);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleConfirm() {
    if (!token || busy) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/account/email-change/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        email?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok || !data.email) {
        throw new Error(
          data?.error ?? "Unable to confirm your new email address.",
        );
      }
      setConfirmedEmail(data.email);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Email address verification failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (confirmedEmail) {
    return (
      <Card variant="accent" padding="lg">
        <div className="flex items-center gap-2 text-xs font-semibold text-accent">
          <CheckCircleIcon className="h-4 w-4" />
          <span>Email address updated</span>
        </div>
        <h1 className="font-display mt-2 text-xl font-semibold text-fg">
          {confirmedEmail} is now active
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
          Your sign-in email has been updated cleanly. Your password and
          zero-knowledge encryption keys were not changed.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/app/settings"
            className={buttonStyles({ variant: "primary", size: "md" })}
          >
            Return to Settings
          </Link>
          <Link
            href="/login"
            className={buttonStyles({ variant: "secondary", size: "md" })}
          >
            Sign in
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card padding="lg">
      <CardHeader>
        <p className="text-xs font-semibold text-accent">
          Email verification
        </p>
        <CardTitle>Confirm your new email address</CardTitle>
        <CardDescription>
          Click below to complete updating your Gateward account email. Your
          encryption keys and vault data stay untouched.
        </CardDescription>
      </CardHeader>

      <CardContent className="mt-5 space-y-4">
        {errorMessage && (
          <AlertBanner variant="danger">{errorMessage}</AlertBanner>
        )}

        <Button
          type="button"
          variant="primary"
          size="md"
          fullWidth
          loading={busy}
          loadingLabel="Confirming email..."
          disabled={!token || busy}
          leftIcon={<MailIcon className="h-4 w-4" />}
          onClick={() => void handleConfirm()}
        >
          Confirm email address
        </Button>
      </CardContent>

      <CardFooter className="mt-6">
        <Link href="/app/settings" className="text-xs text-muted hover:text-fg">
          Back to Settings
        </Link>
      </CardFooter>
    </Card>
  );
}
