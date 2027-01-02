"use client";

import { useState, type FormEvent } from "react";
import {
  AlertBanner,
  Button,
  CheckCircleIcon,
  Input,
  Textarea,
} from "@/components/ui";
import { buildPowHeaders } from "@/lib/security/pow-client";

interface EarlyAccessRequestCardProps {
  requestedPlan: "pro" | "team";
  defaultEmail?: string;
}

export function EarlyAccessRequestCard({
  requestedPlan,
  defaultEmail = "",
}: EarlyAccessRequestCardProps) {
  const planLabel = requestedPlan === "team" ? "Team" : "Pro";
  const [email, setEmail] = useState(defaultEmail);
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setErrorMessage("Please enter a valid email address.");
      return;
    }

    const composedMessage = note.trim()
      ? `[Early Access Request — ${planLabel} plan]\n${note.trim()}`
      : `[Early Access Request — ${planLabel} plan] Requesting early beta access for ${trimmedEmail}.`;

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const powHeaders = await buildPowHeaders("abuse_report");
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...powHeaders },
        body: JSON.stringify({
          category: "early_access",
          rating: null,
          message: composedMessage,
          reply_email: trimmedEmail,
          page_path: "/contact",
          website,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !json?.ok) {
        throw new Error(
          json?.error ?? "Unable to submit request right now. Please try again.",
        );
      }

      setSubmitted(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to submit request right now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div className="mb-6 rounded-2xl border border-success/30 bg-success-soft/40 p-6">
        <div className="flex items-start gap-3">
          <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-success-fg" />
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-fg">
              Early {planLabel} access request received
            </h3>
            <p className="text-xs leading-relaxed text-fg-secondary">
              Thanks! We logged your request for{" "}
              <span className="font-mono text-fg">{email.trim()}</span> and will
              follow up directly with next steps.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-6 rounded-2xl border border-accent/25 bg-surface p-6 gw-shadow-card">
      <div className="space-y-1">
        <h3 className="font-display text-base font-semibold text-fg">
          Request early Gateward {planLabel} beta access
        </h3>
        <p className="text-xs leading-relaxed text-fg-secondary">
          Self-serve {planLabel} billing is opening soon. Leave your account
          email below and our team will reach out to enable early access — no
          email app required.
        </p>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id="early-access-email"
            type="email"
            label="Account or work email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@yourfirm.com"
          />
          <div className="hidden" aria-hidden="true">
            <Input
              id="early-access-website"
              type="text"
              label="Website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>
        </div>

        <Textarea
          id="early-access-note"
          label="Team size or workflow (optional)"
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={`e.g. Accounting firm with 5 staff testing ${planLabel} File Requests`}
        />

        {errorMessage && (
          <AlertBanner variant="danger" onDismiss={() => setErrorMessage(null)}>
            {errorMessage}
          </AlertBanner>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={submitting}
          >
            Request {planLabel} access
          </Button>
          <span className="text-xs text-muted">
            Or email{" "}
            <a
              href="mailto:contact@gateward.dev"
              className="font-mono text-accent underline hover:text-accent-hover"
            >
              contact@gateward.dev
            </a>
          </span>
        </div>
      </form>
    </div>
  );
}
