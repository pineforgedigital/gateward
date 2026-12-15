"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  CheckCircleIcon,
  GatewardLogo,
  LockIcon,
  Modal,
} from "@/components/ui";
import {
  loadStripeV3,
  type StripeElementsGroup,
  type StripePaymentElement,
  type StripeV3Instance,
} from "@/lib/billing/stripe-js";
import { PLAN_CATALOG } from "@/lib/entitlements/plans";

export interface InAppCheckoutIntent {
  readonly tier: "pro" | "team";
  readonly interval: "monthly" | "annual";
  readonly extraSeats: number;
  readonly clientSecret: string;
  readonly subscriptionId: string;
  readonly amountDueCents: number | null;
  readonly currency: string;
}

interface InAppStripeCheckoutModalProps {
  readonly isOpen: boolean;
  readonly publishableKey: string;
  readonly intent: InAppCheckoutIntent | null;
  readonly onClose: () => void;
  readonly onSuccess: (tier: "pro" | "team", subscriptionId: string) => void;
}

function formatAmountDue(
  amountDueCents: number | null,
  currency: string,
  fallbackUsd: number,
): string {
  if (typeof amountDueCents === "number" && Number.isFinite(amountDueCents)) {
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: currency.toUpperCase() || "USD",
      }).format(amountDueCents / 100);
    } catch {
      return `$${(amountDueCents / 100).toFixed(2)}`;
    }
  }
  return `$${fallbackUsd.toFixed(2)}`;
}

export function InAppStripeCheckoutModal({
  isOpen,
  publishableKey,
  intent,
  onClose,
  onSuccess,
}: InAppStripeCheckoutModalProps) {
  if (!isOpen || !intent) {
    return null;
  }

  return (
    <InAppStripeCheckoutModalInner
      key={intent.subscriptionId}
      publishableKey={publishableKey}
      intent={intent}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

function InAppStripeCheckoutModalInner({
  publishableKey,
  intent,
  onClose,
  onSuccess,
}: {
  readonly publishableKey: string;
  readonly intent: InAppCheckoutIntent;
  readonly onClose: () => void;
  readonly onSuccess: (tier: "pro" | "team", subscriptionId: string) => void;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stripeRef = useRef<StripeV3Instance | null>(null);
  const elementsRef = useRef<StripeElementsGroup | null>(null);
  const paymentElementRef = useRef<StripePaymentElement | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let fallbackReadyTimer: number | null = null;

    loadStripeV3(publishableKey)
      .then((stripe) => {
        if (cancelled || !mountRef.current) return;
        stripeRef.current = stripe;

        const elements = stripe.elements({
          clientSecret: intent.clientSecret,
          appearance: {
            theme: "flat",
            variables: {
              colorPrimary: "#4F46E5",
              colorBackground: "#F7F9FC",
              colorText: "#0A2540",
              colorTextSecondary: "#475569",
              colorDanger: "#DC2626",
              fontFamily:
                "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
              spacingUnit: "4px",
              borderRadius: "8px",
            },
            rules: {
              ".Input": {
                border: "1px solid #E2E8F0",
                backgroundColor: "#FFFFFF",
                boxShadow: "none",
              },
              ".Input:focus": {
                borderColor: "#4F46E5",
                boxShadow: "0 0 0 2px rgba(79, 70, 229, 0.16)",
              },
              ".Tab": {
                border: "1px solid #E2E8F0",
                backgroundColor: "#FFFFFF",
              },
              ".Tab--selected": {
                borderColor: "#4F46E5",
                backgroundColor: "#EEF2FF",
                color: "#312E81",
              },
            },
          },
        });
        elementsRef.current = elements;

        const paymentElement = elements.create("payment", { layout: "tabs" });
        paymentElementRef.current = paymentElement;

        if (typeof paymentElement.on === "function") {
          paymentElement.on("ready", () => {
            if (!cancelled) {
              setIsReady(true);
            }
          });
        }
        fallbackReadyTimer = window.setTimeout(() => {
          if (!cancelled) {
            setIsReady(true);
          }
        }, 900);

        paymentElement.mount(mountRef.current);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Unable to load secure payment form.",
        );
      });

    return () => {
      cancelled = true;
      if (fallbackReadyTimer !== null) {
        window.clearTimeout(fallbackReadyTimer);
      }
      try {
        paymentElementRef.current?.unmount();
        paymentElementRef.current?.destroy();
      } catch {
        // Ignore teardown issues on already-removed nodes
      }
      paymentElementRef.current = null;
      elementsRef.current = null;
      stripeRef.current = null;
    };
  }, [publishableKey, intent.clientSecret]);

  async function handleConfirmSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripeRef.current || !elementsRef.current || submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const result = await stripeRef.current.confirmPayment({
        elements: elementsRef.current,
        confirmParams: {
          return_url: `${window.location.origin}/app/billing?checkout=success`,
        },
        redirect: "if_required",
      });

      if (result.error) {
        setErrorMessage(
          result.error.message ??
            "Your payment could not be completed. Please check your details and try again.",
        );
        return;
      }

      onSuccess(intent.tier, intent.subscriptionId);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "An unexpected error occurred while confirming payment.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const planInfo = PLAN_CATALOG[intent.tier];
  const baseUsd =
    intent.interval === "annual"
      ? planInfo.annualMonthlyPriceUsd * 12
      : planInfo.monthlyPriceUsd;
  const extraSeatMonthlyUsd = planInfo.extraSeatMonthlyPriceUsd ?? 9;
  const fallbackUsd =
    intent.tier === "team"
      ? baseUsd +
        intent.extraSeats *
          (intent.interval === "annual"
            ? extraSeatMonthlyUsd * 12
            : extraSeatMonthlyUsd)
      : baseUsd;
  const totalFormatted = formatAmountDue(
    intent.amountDueCents,
    intent.currency,
    fallbackUsd,
  );
  const perks =
    intent.tier === "team"
      ? [
          `${3 + intent.extraSeats} included team member seats`,
          "5.0 GiB max transfer size and 30-day retention",
          "Organization security rules, BYOS S3/R2 storage, and branded portal",
          "Signer receipts, Client Folders, and priority audit exports",
        ]
      : [
          "1.0 GiB max transfer size and 30-day retention",
          "Branded upload portal (/p/slug) with logo and accent color",
          "Watermarked safe previews, Privacy Curtain, and signature receipts",
          "Automated expiry chasing and expanded workspace quotas",
        ];

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="xl"
      preventClose={submitting}
      eyebrow="Gateward Billing"
      title={`Subscribe to ${planInfo.displayName}`}
      description="Complete your plan upgrade without leaving your Gateward workspace."
    >
      <div className="grid gap-6 md:grid-cols-5">
        <div className="space-y-4 rounded-xl border border-border bg-canvas p-5 md:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GatewardLogo className="h-5 w-5 shrink-0" />
              <span className="font-display text-sm font-semibold text-fg">
                {planInfo.displayName}
              </span>
            </div>
            <Badge variant="accent" size="sm">
              {intent.interval === "annual" ? "Annual" : "Monthly"}
            </Badge>
          </div>

          <div className="border-y border-border/80 py-3.5">
            <p className="text-xs text-muted">Due today</p>
            <p className="mt-1 font-display text-2xl font-semibold tracking-tight text-fg">
              {totalFormatted}
            </p>
            {intent.tier === "team" && intent.extraSeats > 0 && (
              <p className="mt-1 text-xs text-fg-secondary">
                Includes base 3 seats + {intent.extraSeats} extra seats
              </p>
            )}
          </div>

          <ul className="space-y-2">
            {perks.map((perk) => (
              <li
                key={perk}
                className="flex items-start gap-2 text-xs leading-relaxed text-fg-secondary"
              >
                <CheckCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>{perk}</span>
              </li>
            ))}
          </ul>

          <p className="text-[11px] leading-relaxed text-muted">
            Renews automatically until canceled in Account Billing Settings. By
            subscribing, you agree to our{" "}
            <Link href="/legal/terms" className="text-accent hover:underline">
              Terms
            </Link>
            ,{" "}
            <Link href="/legal/privacy" className="text-accent hover:underline">
              Privacy Policy
            </Link>
            , and{" "}
            <Link href="/legal/refunds" className="text-accent hover:underline">
              Refund Policy
            </Link>
            .
          </p>
        </div>

        <form
          onSubmit={(e) => void handleConfirmSubmit(e)}
          className="space-y-4 md:col-span-3"
        >
          {!isReady && !errorMessage && (
            <div className="rounded-xl border border-border bg-canvas px-4 py-6 text-center text-xs text-muted">
              Loading secure payment fields...
            </div>
          )}

          <div
            ref={mountRef}
            className={
              isReady
                ? "min-h-[220px] rounded-xl border border-border bg-surface p-3"
                : "sr-only"
            }
          />

          {errorMessage && (
            <AlertBanner variant="danger">{errorMessage}</AlertBanner>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <LockIcon className="h-3.5 w-3.5 text-accent" />
              <span>Encrypted payment via Stripe</span>
            </span>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={submitting}
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={!isReady || submitting}
                loading={submitting}
                loadingLabel="Confirming payment..."
              >
                Subscribe ({totalFormatted})
              </Button>
            </div>
          </div>
        </form>
      </div>
    </Modal>
  );
}
