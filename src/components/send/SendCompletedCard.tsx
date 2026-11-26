"use client";

import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardFooter,
  CopyButton,
  Input,
} from "@/components/ui";
import type { CompletedTransfer } from "@/components/send/types";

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
  const displayError = copyError ?? errorMessage;

  return (
    <Card padding="lg" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
        <div>
          <p className="text-xs font-medium text-accent">
            {completed.channel === "magic_link"
              ? "Ready to share"
              : "Email dispatched"}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-fg sm:text-2xl">
            {completed.channel === "magic_link"
              ? "Your private link is ready"
              : completed.channel === "contact_drop"
                ? "Delivered to verified contact"
                : completed.emailQueued
                  ? "Handoff email queued for retry"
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
            <Badge variant="accent" size="sm" dot>
              Active
            </Badge>
          )}
        </div>
      </div>

      {completed.channel === "magic_link" ? (
        <div className="space-y-4">
          <Input
            id="magic-link-output"
            type="text"
            label="Private link"
            monospace
            readOnly
            value={completed.shareUrl}
            onFocus={(e) => e.currentTarget.select()}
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
              Protected handoff sent to{" "}
              <span className="font-mono font-semibold text-fg">
                {completed.recipientEmail}
              </span>
              . The email alone isn&apos;t enough — they&apos;ll confirm a
              6-digit verification code sent to their inbox to open it.
            </>
          )}
        </AlertBanner>
      )}

      {completed.pinProtected && (
        <AlertBanner variant="info">
          Share the passcode with your recipient over a{" "}
          <strong className="font-semibold text-fg">separate channel</strong>{" "}
          (such as SMS or a phone call). The transfer locks and deletes after 5
          wrong attempts.
        </AlertBanner>
      )}

      <dl className="grid gap-3 border-t border-border pt-5 text-xs sm:grid-cols-2">
        <div>
          <dt className="font-medium text-muted">Delivery ID</dt>
          <dd className="mt-1 font-mono text-fg">{completed.transferUuid}</dd>
        </div>
        <div>
          <dt className="font-medium text-muted">Automatically deletes at</dt>
          <dd className="mt-1 font-mono text-fg">
            {new Date(completed.expiresAt).toLocaleString()}
          </dd>
        </div>
      </dl>

      {displayError && (
        <AlertBanner variant="danger">{displayError}</AlertBanner>
      )}

      <CardFooter>
        <Button type="button" variant="secondary" size="md" onClick={onReset}>
          Send another transfer
        </Button>
      </CardFooter>
    </Card>
  );
}
