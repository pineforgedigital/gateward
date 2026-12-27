"use client";

import Link from "next/link";
import { useState } from "react";
import { PhoneScanQrModal } from "@/components/shared/PhoneScanQrModal";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardFooter,
  CopyButton,
  LockIcon,
} from "@/components/ui";
import type { CompletedTransfer } from "@/components/send/types";
import { buildTransferEmailReadyBlock } from "@/lib/transfers/email-ready-block";

interface SendCompletedCardProps {
  completed: CompletedTransfer;
  errorMessage: string | null;
  onReset: () => void;
}

export function SendCompletedCard({
  completed,
  errorMessage,
  onReset,
}: SendCompletedCardProps) {
  const [copyError, setCopyError] = useState<string | null>(null);
  const [showQrModal, setShowQrModal] = useState(false);
  const displayError = copyError ?? errorMessage;
  const emailReadyBlock =
    completed.channel === "magic_link"
      ? buildTransferEmailReadyBlock({
          shareUrl: completed.shareUrl,
          expiresAt: completed.expiresAt,
          burnAfterView: completed.burnAfterView,
          pinProtected: completed.pinProtected,
        })
      : null;

  return (
    <Card padding="lg" className="gw-animate-panel space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
        <div>
          <p className="text-xs font-medium text-accent">
            {completed.channel === "magic_link"
              ? "Ready to share"
              : "Email dispatched"}
          </p>
          <h1 className="mt-1 font-display text-xl font-semibold tracking-tight text-fg sm:text-2xl">
            {completed.channel === "magic_link"
              ? "Your private link is ready"
              : completed.channel === "contact_drop"
                ? "Delivered to verified contact"
                : completed.emailQueued
                  ? "Delivery email queued for retry"
                  : "Protected email sent"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {completed.pinProtected && (
            <Badge variant="warning" size="sm">
              Passcode required
            </Badge>
          )}
          {completed.burnAfterView ? (
            <Badge variant="warning" size="sm">
              Deletes after viewing
            </Badge>
          ) : (
            <Badge variant="success" size="sm" dot>
              Active
            </Badge>
          )}
        </div>
      </div>

      {completed.channel === "magic_link" ? (
        <div className="space-y-4">
          {/* Framed #fragment link copy box */}
          <div className="overflow-hidden rounded-xl border border-border bg-surface gw-shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas px-4 py-2">
              <label
                htmlFor="magic-link-output"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-secondary"
              >
                <LockIcon className="h-3.5 w-3.5 text-accent" />
                <span>Private link</span>
              </label>
              <span className="text-[11px] text-muted">
                Unlock key stays in <span className="font-mono">#fragment</span> (never sent to server)
              </span>
            </div>
            <div className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center">
              <input
                id="magic-link-output"
                type="text"
                readOnly
                value={completed.shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-lg border border-border bg-canvas px-3 py-2 font-mono text-xs text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
              <CopyButton
                value={completed.shareUrl}
                label="Copy private link"
                copiedLabel="Copied"
                sensitive
                autoClearSeconds={30}
                variant="primary"
                size="md"
                onError={(msg) => setCopyError(msg)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {emailReadyBlock && (
              <CopyButton
                value={emailReadyBlock}
                label="Copy Email-Ready Block"
                copiedLabel="Copied email block"
                sensitive
                autoClearSeconds={30}
                variant="secondary"
                size="sm"
                onError={(msg) => setCopyError(msg)}
              />
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setShowQrModal(true)}
            >
              Show QR code
            </Button>
          </div>

          {emailReadyBlock && (
            <details className="rounded-lg border border-border bg-canvas px-4 py-3">
              <summary className="cursor-pointer text-xs font-medium text-fg-secondary hover:text-fg">
                Preview email-ready message snippet
              </summary>
              <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-lg border border-border bg-surface p-3 text-xs leading-relaxed text-fg-secondary">
                {emailReadyBlock}
              </pre>
            </details>
          )}

          <AlertBanner variant="warning">
            Gateward does not store your unlock key. If you close this page
            without copying the link, you will need to create a new transfer.
          </AlertBanner>
        </div>
      ) : (
        <AlertBanner variant="success">
          {completed.channel === "contact_drop" ? (
            <>
              Encrypted directly for{" "}
              <span className="font-mono font-semibold text-fg">
                {completed.recipientEmail}
              </span>
              . We sent a notification pointing them to{" "}
              <span className="font-mono">/app/contacts</span> (with zero unlock
              keys in the email).
            </>
          ) : (
            <>
              Protected transfer sent to{" "}
              <span className="font-mono font-semibold text-fg">
                {completed.recipientEmail}
              </span>
              . The email alone isn&apos;t enough; they&apos;ll confirm a
              6-digit verification code sent to their inbox to open it.
            </>
          )}
        </AlertBanner>
      )}

      {completed.pinProtected && (
        <AlertBanner variant="neutral">
          Share the passcode with your recipient over a{" "}
          <strong className="font-semibold text-fg">separate channel</strong>{" "}
          (such as SMS or a phone call). The transfer locks and deletes after 5
          wrong attempts.
        </AlertBanner>
      )}

      <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border text-xs sm:grid-cols-2">
        <div className="bg-surface px-4 py-3">
          <dt className="text-[11px] font-medium text-muted">Delivery ID</dt>
          <dd className="mt-1 font-mono text-fg">{completed.transferUuid}</dd>
        </div>
        <div className="bg-surface px-4 py-3">
          <dt className="text-[11px] font-medium text-muted">Automatically deletes at</dt>
          <dd className="mt-1 font-mono tabular-nums text-fg">
            {new Date(completed.expiresAt).toLocaleString()}
          </dd>
        </div>
      </dl>

      {displayError && (
        <AlertBanner variant="danger">{displayError}</AlertBanner>
      )}

      <CardFooter className="justify-start">
        <Button type="button" variant="secondary" size="md" onClick={onReset}>
          Send another transfer
        </Button>
        <Link
          href="/app"
          className={buttonStyles({ variant: "outline", size: "md" })}
        >
          View in Overview
        </Link>
      </CardFooter>

      {completed.channel === "magic_link" && (
        <PhoneScanQrModal
          isOpen={showQrModal}
          onClose={() => setShowQrModal(false)}
          title="Open private link on another device"
          description="Scan with a phone camera to open this encrypted link directly."
          targetUrl={completed.shareUrl}
          hasSecretFragment
        />
      )}
    </Card>
  );
}
