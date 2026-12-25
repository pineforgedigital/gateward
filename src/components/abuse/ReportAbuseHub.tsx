"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  RecipientLanguageSwitcher,
  RecipientLocaleProvider,
  useRecipientLocale,
} from "@/components/i18n/RecipientLocaleProvider";
import { MarketingBreadcrumbs } from "@/components/public/marketing/MarketingPrimitives";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  SectionHeader,
  Select,
  ShieldIcon,
  Textarea,
} from "@/components/ui";
import {
  ABUSE_CATEGORIES,
  ABUSE_TARGET_KINDS,
  MAX_ABUSE_REASON_LENGTH,
  MIN_ABUSE_REASON_LENGTH,
  abuseUuidSchema,
  parseAbuseTargetInput,
  stripFragmentKeysFromText,
  type AbuseCategory,
  type AbuseTargetKind,
} from "@/lib/abuse/validation";
import {
  formatRecipientMessage,
  type RecipientLocale,
} from "@/lib/i18n/recipient";
import { LEGAL_REPORT_ABUSE_MAILTO } from "@/lib/legal/config";
import {
  consumeFragmentKey,
  forgetFragmentKey,
} from "@/lib/security/fragment-key-cache";
import { buildPowHeaders } from "@/lib/security/pow-client";

export interface ReportAbuseHubProps {
  readonly initialLocale?: RecipientLocale;
  readonly initialTargetKind?: AbuseTargetKind;
  readonly initialTargetId?: string;
}

export function ReportAbuseHub({
  initialLocale,
  initialTargetKind,
  initialTargetId,
}: ReportAbuseHubProps) {
  return (
    <RecipientLocaleProvider initialLocale={initialLocale}>
      <ReportAbuseHubInner
        initialTargetKind={initialTargetKind}
        initialTargetId={initialTargetId}
      />
    </RecipientLocaleProvider>
  );
}

function ReportAbuseHubInner({
  initialTargetKind,
  initialTargetId,
}: {
  readonly initialTargetKind?: AbuseTargetKind;
  readonly initialTargetId?: string;
}) {
  const { locale, t } = useRecipientLocale();
  const [targetInput, setTargetInput] = useState(initialTargetId ?? "");
  const [targetKind, setTargetKind] = useState<AbuseTargetKind>(
    initialTargetKind ?? "transfer",
  );
  const [detectedKind, setDetectedKind] = useState<AbuseTargetKind | null>(
    null,
  );
  const [category, setCategory] = useState<AbuseCategory>("phishing");
  const [reason, setReason] = useState("");
  const [fragmentStripped, setFragmentStripped] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const ignoringFragmentRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hash) {
      consumeFragmentKey("report:hub");
      forgetFragmentKey("report:hub");
    }
  }, []);

  function handleTargetInputChange(rawValue: string) {
    if (rawValue.includes("#")) {
      const parsed = parseAbuseTargetInput(rawValue);
      setTargetInput(parsed.displayValue);
      setFragmentStripped(true);
      ignoringFragmentRef.current = rawValue.endsWith("#");
      setDetectedKind(parsed.targetKind);
      if (parsed.targetKind) {
        setTargetKind(parsed.targetKind);
      }
      if (error) {
        setError(null);
      }
      return;
    }

    // When a visitor types '#' manually, '#' was already stripped cleanly on that
    // keystroke; discard trailing typed fragment characters so the key does not append
    // directly onto the URL/UUID while keeping paste and backspace editing normal.
    if (
      ignoringFragmentRef.current &&
      rawValue.length === targetInput.length + 1 &&
      rawValue.startsWith(targetInput)
    ) {
      setFragmentStripped(true);
      return;
    }

    ignoringFragmentRef.current = false;
    const parsed = parseAbuseTargetInput(rawValue);
    setTargetInput(parsed.displayValue);
    if (parsed.fragmentStripped) {
      setFragmentStripped(true);
    }
    setDetectedKind(parsed.targetKind);
    if (parsed.targetKind) {
      setTargetKind(parsed.targetKind);
    }
    if (error) {
      setError(null);
    }
  }

  function handleReasonChange(rawValue: string) {
    const { sanitized, redactedCount } = stripFragmentKeysFromText(rawValue);
    if (redactedCount > 0) {
      setReason(sanitized);
      setFragmentStripped(true);
    } else {
      setReason(rawValue);
    }
    if (error) {
      setError(null);
    }
  }

  function handleReset() {
    ignoringFragmentRef.current = false;
    setTargetInput("");
    setTargetKind("transfer");
    setDetectedKind(null);
    setCategory("phishing");
    setReason("");
    setFragmentStripped(false);
    setError(null);
    setReferenceId(null);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const parsedTarget = parseAbuseTargetInput(targetInput);
    const effectiveKind = parsedTarget.targetKind ?? targetKind;
    const validUuid = parsedTarget.targetId
      ? abuseUuidSchema.safeParse(parsedTarget.targetId)
      : null;

    if (!validUuid?.success) {
      setError(t.abuse.hub.invalidTargetError);
      return;
    }

    const { sanitized, redactedCount } = stripFragmentKeysFromText(reason);
    if (redactedCount > 0) {
      setFragmentStripped(true);
      setReason(sanitized);
    }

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
          target_kind: effectiveKind,
          target_id: validUuid.data,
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
      setTargetInput("");
      setDetectedKind(null);
      setReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t.abuse.genericError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <section className="gw-hero-grid border-b border-border bg-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
          <MarketingBreadcrumbs
            items={[
              {
                label:
                  locale === "es"
                    ? "Inicio"
                    : locale === "fr"
                      ? "Accueil"
                      : "Home",
                href: "/",
              },
              { label: t.shell.reportAbuse },
            ]}
            className="mb-3 sm:mb-4"
          />
          <SectionHeader
            eyebrow={t.abuse.hub.eyebrow}
            title={t.abuse.hub.title}
            description={t.abuse.hub.description}
            actions={<RecipientLanguageSwitcher />}
            className="border-b-0 pb-0"
          />
        </div>
      </section>

      <div className="gw-animate-in mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:px-6 sm:py-12">

      <Card padding="lg">
        {referenceId ? (
          <div className="space-y-4">
            <AlertBanner variant="success" title={t.abuse.successTitle}>
              <p>{t.abuse.successBody}</p>
            </AlertBanner>
            <div className="rounded-lg border border-border bg-canvas px-3.5 py-3 text-xs">
              <p className="font-medium text-muted">{t.abuse.referenceLabel}</p>
              <p className="mt-1 break-all font-mono text-fg">{referenceId}</p>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleReset}
              >
                {t.abuse.hub.submitAnotherButton}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
            <AlertBanner variant="info">
              <p>{t.abuse.privacyNotice}</p>
            </AlertBanner>

            {fragmentStripped && (
              <AlertBanner variant="info">
                <p>{t.abuse.hub.fragmentStrippedNotice}</p>
              </AlertBanner>
            )}

            <div className="space-y-2">
              <Input
                id="report-target-input"
                label={t.abuse.hub.targetInputLabel}
                value={targetInput}
                onChange={(e) => handleTargetInputChange(e.target.value)}
                onBlur={() => {
                  ignoringFragmentRef.current = false;
                }}
                placeholder={t.abuse.hub.targetInputPlaceholder}
                hint={t.abuse.hub.targetInputHint}
                disabled={submitting}
                required
              />
              {detectedKind && (
                <div>
                  <Badge variant="accent" size="sm">
                    {formatRecipientMessage(t.abuse.hub.detectedTypeLabel, {
                      type: t.abuse.hub.targetKinds[detectedKind],
                    })}
                  </Badge>
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                id="report-target-kind"
                label={t.abuse.hub.targetKindLabel}
                value={targetKind}
                disabled={submitting}
                onChange={(e) => {
                  setDetectedKind(null);
                  setTargetKind(e.target.value as AbuseTargetKind);
                }}
              >
                {ABUSE_TARGET_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t.abuse.hub.targetKinds[kind]}
                  </option>
                ))}
              </Select>

              <Select
                id="report-category"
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
            </div>

            <div className="space-y-1">
              <Textarea
                id="report-reason"
                label={t.abuse.reasonLabel}
                value={reason}
                onChange={(e) => handleReasonChange(e.target.value)}
                placeholder={t.abuse.reasonPlaceholder}
                hint={t.abuse.reasonHint}
                maxLength={MAX_ABUSE_REASON_LENGTH}
                rows={4}
                disabled={submitting}
                required
              />
              <p className="text-right text-xs text-muted">
                {formatRecipientMessage(t.abuse.hub.charCount, {
                  count: reason.length,
                  max: MAX_ABUSE_REASON_LENGTH,
                })}
              </p>
            </div>

            {error && <AlertBanner variant="danger">{error}</AlertBanner>}

            <div className="flex justify-end pt-1">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={submitting}
                loadingLabel={t.abuse.submittingLabel}
              >
                {t.abuse.submitButton}
              </Button>
            </div>
          </form>
        )}
      </Card>

      <Card variant="subtle">
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldIcon className="h-4 w-4 text-accent" />
            <CardTitle className="text-base">
              {t.abuse.hub.zeroKnowledgeTitle}
            </CardTitle>
          </div>
          <CardDescription>{t.abuse.hub.zeroKnowledgeBody}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted">
            {t.abuse.hub.legalFallbackPrefix}
            <Link
              href="/legal/acceptable-use"
              className="font-medium text-accent hover:underline"
            >
              {t.abuse.hub.acceptableUseLinkLabel}
            </Link>
            {t.abuse.hub.legalFallbackMiddle}
            <a
              href={LEGAL_REPORT_ABUSE_MAILTO}
              className="font-medium text-accent hover:underline"
            >
              {t.abuse.hub.legalEmailLinkLabel}
            </a>
            .
          </p>
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
