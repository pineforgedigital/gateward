"use client";

import { useState, type FormEvent } from "react";
import {
  AlertBanner,
  Button,
  CheckCircleIcon,
  Input,
  Textarea,
} from "@/components/ui";
import type { BetaFeedbackCategory } from "@/lib/email/templates";
import { buildPowHeaders } from "@/lib/security/pow-client";

const FEEDBACK_CATEGORIES: readonly {
  readonly id: BetaFeedbackCategory;
  readonly label: string;
  readonly placeholder: string;
}[] = [
  {
    id: "bug",
    label: "Bug report",
    placeholder:
      "Describe what happened, which screen you were on, and what you expected to see...",
  },
  {
    id: "feature",
    label: "Feature idea",
    placeholder:
      "Tell us what workflow or feature would make Gateward more useful for you or your clients...",
  },
  {
    id: "ux",
    label: "UX / design",
    placeholder:
      "Let us know if anything felt confusing, cramped on mobile, or harder than expected...",
  },
  {
    id: "general",
    label: "General note",
    placeholder:
      "Share any thoughts on Gateward during our Free Open Beta...",
  },
];

const RATING_OPTIONS = [1, 2, 3, 4, 5] as const;

export interface BetaFeedbackFormProps {
  readonly defaultEmail?: string;
  readonly pagePath?: string | null;
  readonly onDone?: () => void;
  readonly doneLabel?: string;
}

export function BetaFeedbackForm({
  defaultEmail = "",
  pagePath = null,
  onDone,
  doneLabel = "Done",
}: BetaFeedbackFormProps) {
  const [category, setCategory] = useState<BetaFeedbackCategory>("bug");
  const [rating, setRating] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [replyEmail, setReplyEmail] = useState(defaultEmail);
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const selectedMeta =
    FEEDBACK_CATEGORIES.find((item) => item.id === category) ??
    FEEDBACK_CATEGORIES[0]!;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmedMessage = message.trim();
    if (trimmedMessage.length < 10) {
      setErrorMessage("Please share at least 10 characters of feedback.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const powHeaders = await buildPowHeaders("abuse_report");
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...powHeaders },
        body: JSON.stringify({
          category,
          rating,
          message: trimmedMessage,
          reply_email: replyEmail.trim(),
          page_path: pagePath ?? undefined,
          website,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        ok?: boolean;
      } | null;

      if (!res.ok || !json?.ok) {
        throw new Error(
          json?.error ?? "Unable to send feedback right now. Please try again.",
        );
      }

      setSubmitted(true);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to send feedback right now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleReset() {
    setSubmitted(false);
    setErrorMessage(null);
    setMessage("");
    setRating(null);
  }

  if (submitted) {
    return (
      <div className="space-y-5 py-2 text-center">
        <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-success-soft text-success-fg">
          <CheckCircleIcon className="h-5 w-5" />
        </span>
        <div className="space-y-1.5">
          <h3 className="font-display text-base font-semibold text-fg">
            Thanks for helping improve Gateward
          </h3>
          <p className="mx-auto max-w-md text-xs leading-relaxed text-fg-secondary">
            Your note has been sent directly to our team. If you left an email
            address and asked a question, we will follow up shortly.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleReset}
          >
            Send another note
          </Button>
          {onDone && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={onDone}
            >
              {doneLabel}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <div className="space-y-2">
        <p className="text-xs font-medium text-fg-secondary">
          What is your feedback about?
        </p>
        <div
          role="group"
          aria-label="Feedback category"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {FEEDBACK_CATEGORIES.map((item) => {
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(item.id)}
                className={`cursor-pointer rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-fg-secondary">
            Overall experience so far (optional)
          </p>
          {rating !== null && (
            <button
              type="button"
              onClick={() => setRating(null)}
              className="cursor-pointer text-[11px] text-muted hover:text-fg"
            >
              Clear
            </button>
          )}
        </div>
        <div
          role="group"
          aria-label="Experience rating from 1 to 5"
          className="grid grid-cols-5 gap-2"
        >
          {RATING_OPTIONS.map((num) => {
            const selected = rating === num;
            return (
              <button
                key={num}
                type="button"
                aria-pressed={selected}
                onClick={() => setRating(selected ? null : num)}
                className={`cursor-pointer rounded-lg border py-2 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  selected
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
                }`}
              >
                {num} / 5
              </button>
            );
          })}
        </div>
      </div>

      <Textarea
        label="Your message"
        labelAction={
          <span className="font-mono text-[11px] tabular-nums text-muted">
            {message.length} / 2000
          </span>
        }
        required
        rows={4}
        minLength={10}
        maxLength={2000}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder={selectedMeta.placeholder}
        hint="Do not include passwords, Recovery Keys, or private #fragment transfer links."
      />

      <Input
        type="email"
        label="Reply email (optional)"
        maxLength={254}
        value={replyEmail}
        onChange={(e) => setReplyEmail(e.target.value)}
        placeholder="you@example.com"
        hint="Add your email if you would like a reply from our team."
      />

      <input
        type="text"
        name="website"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="sr-only"
      />

      {errorMessage && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMessage(null)}>
          {errorMessage}
        </AlertBanner>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4">
        {onDone && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={submitting}
            onClick={onDone}
          >
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          size="md"
          loading={submitting}
          loadingLabel="Sending feedback..."
          disabled={submitting}
        >
          Send beta feedback
        </Button>
      </div>
    </form>
  );
}
