"use client";

import { useState } from "react";
import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import {
  AlertBanner,
  Button,
  Modal,
  Select,
  Textarea,
} from "@/components/ui";
import {
  ABUSE_CATEGORIES,
  MAX_ABUSE_REASON_LENGTH,
  MIN_ABUSE_REASON_LENGTH,
  stripFragmentKeysFromText,
  type AbuseCategory,
  type AbuseTargetKind,
} from "@/lib/abuse/validation";
import { buildPowHeaders } from "@/lib/security/pow-client";

export interface ReportAbuseTarget {
  readonly kind: AbuseTargetKind;
  readonly id: string;
}

interface ReportAbuseModalProps {
  readonly target: ReportAbuseTarget;
}

export function ReportAbuseModal({ target }: ReportAbuseModalProps) {
  const { t } = useRecipientLocale();
  const [isOpen, setIsOpen] = useState(false);
  const [category, setCategory] = useState<AbuseCategory>("phishing");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [referenceId, setReferenceId] = useState<string | null>(null);

  function openModal() {
    setError(null);
    setReferenceId(null);
    setIsOpen(true);
  }

  function closeModal() {
    if (submitting) return;
    setIsOpen(false);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const { sanitized } = stripFragmentKeysFromText(reason);
    if (sanitized.length < MIN_ABUSE_REASON_LENGTH) {
      setError(t.abuse.validationTooShort);
      return;
    }

    setSubmitting(true);
    try {
      const powHeaders = await buildPowHeaders("abuse_report");
      const res = await fetch("/api/abuse/report", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...powHeaders,
        },
        body: JSON.stringify({
          target_kind: target.kind,
          target_id: target.id,
          category,
          reason: sanitized,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        reference_id?: string | null;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? t.abuse.genericError);
      }

      setReferenceId(data.reference_id ?? "recorded");
      setReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t.abuse.genericError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="cursor-pointer underline decoration-border underline-offset-2 transition-colors hover:text-fg focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {t.abuse.triggerLabel}
      </button>

      <Modal
        isOpen={isOpen}
        onClose={closeModal}
        eyebrow={t.abuse.modalEyebrow}
        title={t.abuse.modalTitle}
        description={t.abuse.modalDescription}
        preventClose={submitting}
      >
        {referenceId ? (
          <div className="space-y-4">
            <AlertBanner variant="success" title={t.abuse.successTitle}>
              <p>{t.abuse.successBody}</p>
            </AlertBanner>
            <div className="rounded-lg border border-warm-border bg-warm-canvas px-3 py-2.5 text-xs">
              <p className="font-medium text-muted">{t.abuse.referenceLabel}</p>
              <p className="mt-1 font-mono text-fg break-all">{referenceId}</p>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setIsOpen(false)}
              >
                {t.abuse.closeButton}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <AlertBanner variant="info">
              <p>{t.abuse.privacyNotice}</p>
            </AlertBanner>

            <Select
              id="abuse-report-category"
              label={t.abuse.categoryLabel}
              value={category}
              disabled={submitting}
              onChange={(e) => setCategory(e.target.value as AbuseCategory)}
            >
              {ABUSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {t.abuse.categories[cat]}
                </option>
              ))}
            </Select>

            <Textarea
              id="abuse-report-reason"
              label={t.abuse.reasonLabel}
              value={reason}
              onChange={(e) => {
                const { sanitized, redactedCount } = stripFragmentKeysFromText(
                  e.target.value,
                );
                setReason(redactedCount > 0 ? sanitized : e.target.value);
              }}
              placeholder={t.abuse.reasonPlaceholder}
              hint={t.abuse.reasonHint}
              maxLength={MAX_ABUSE_REASON_LENGTH}
              rows={4}
              disabled={submitting}
              required
            />

            {error && <AlertBanner variant="danger">{error}</AlertBanner>}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={submitting}
                onClick={closeModal}
              >
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={submitting}
                loadingLabel={t.abuse.submittingLabel}
              >
                {t.abuse.submitButton}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
