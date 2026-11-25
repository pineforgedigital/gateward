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
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            {completed.channel === "magic_link"
              ? "Encrypted & Ready"
              : "Email Dispatched"}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-fg sm:text-2xl">
            {completed.channel === "magic_link"
              ? "Share your zero-knowledge link"
              : completed.channel === "contact_drop"
                ? "Direct Contact Drop Delivered"
                : completed.emailQueued
                  ? "Split-Key Handoff Queued for Retry"
                  : "Split-Key Handoff Email Sent"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {completed.pinProtected && (
            <Badge variant="warning" size="sm">
              2FA PIN PROTECTED
            </Badge>
          )}
          {completed.burnAfterView ? (
            <Badge variant="warning" size="sm">
              BURN AFTER VIEWING
            </Badge>
          ) : (
            <Badge variant="accent" size="sm" dot>
              ACTIVE
            </Badge>
          )}
        </div>
      </div>

      {completed.channel === "magic_link" ? (
        <div className="space-y-4">
          <Input
            id="magic-link-output"
            type="text"
            label="Magic Link (key stays in #fragment)"
            monospace
            readOnly
            value={completed.shareUrl}
            onFocus={(e) => e.currentTarget.select()}
          />
          <CopyButton
            value={completed.shareUrl}
            label="Copy Magic Link"
            copiedLabel="Copied"
            sensitive
            autoClearSeconds={30}
            variant="primary"
            size="md"
            onError={(msg) => setCopyError(msg)}
          />

          <AlertBanner variant="warning">
            Gateward does not store this link&apos;s decryption key. If you
            close this window before copying it, you will need to create a new
            transfer.
          </AlertBanner>
        </div>
      ) : (
        <AlertBanner variant="success">
          {completed.channel === "contact_drop" ? (
            <>
              Encrypted directly to{" "}
              <span className="font-mono font-semibold text-fg">
                {completed.recipientEmail}
              </span>
              &apos;s X25519 identity key. A zero-key notification email was sent
              pointing them to <span className="font-mono">/app/contacts</span>.
            </>
          ) : (
            <>
              Handoff link sent to{" "}
              <span className="font-mono font-semibold text-fg">
                {completed.recipientEmail}
              </span>
              . The email carries only{" "}
              <span className="font-mono text-fg">KeyA</span>; Gateward
              withholds <span className="font-mono text-fg">KeyB</span> until
              they confirm a 6-digit email verification code.
            </>
          )}
        </AlertBanner>
      )}

      {completed.pinProtected && (
        <AlertBanner variant="info">
          Share the 2FA PIN with your recipient via a{" "}
          <strong className="font-semibold text-fg">separate channel</strong>{" "}
          (e.g., SMS or phone call). This transfer permanently auto-burns after
          5 failed PIN attempts.
        </AlertBanner>
      )}

      <dl className="grid gap-3 border-t border-border pt-5 text-xs sm:grid-cols-2">
        <div>
          <dt className="font-mono text-muted uppercase">Transfer ID</dt>
          <dd className="mt-1 font-mono text-fg">{completed.transferUuid}</dd>
        </div>
        <div>
          <dt className="font-mono text-muted uppercase">Auto-Expires At</dt>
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
          Create Another Transfer
        </Button>
      </CardFooter>
    </Card>
  );
}
