"use client";

import type { RevealViewState } from "@/components/reveal/types";
import { AlertBanner, Badge, Card, ProgressBar } from "@/components/ui";

type RevealStatusState = Extract<
  RevealViewState,
  { kind: "initializing" | "missing_key" | "unavailable" | "decrypting" | "error" }
>;

interface RevealStatusCardProps {
  state: RevealStatusState;
}

export function RevealStatusCard({ state }: RevealStatusCardProps) {
  if (state.kind === "initializing") {
    return (
      <Card padding="lg">
        <ProgressBar
          label="Checking local decryption key..."
          detail="Web Crypto"
          indeterminate
        />
      </Card>
    );
  }

  if (state.kind === "missing_key") {
    return (
      <Card variant="warning" padding="lg">
        <Badge variant="warning" size="sm">
          Incomplete Link
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          Decryption key missing
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          This link is incomplete. The decryption key is missing from the URL.
        </p>
      </Card>
    );
  }

  if (state.kind === "unavailable") {
    return (
      <Card padding="lg">
        <Badge variant="neutral" size="sm">
          Transfer Unavailable
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          No longer available
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          This transfer is no longer available. It may have expired, been viewed
          already, or been revoked by the sender.
        </p>
      </Card>
    );
  }

  if (state.kind === "decrypting") {
    return (
      <Card padding="lg" className="space-y-4">
        <Badge variant="accent" size="sm" dot>
          Local Web Crypto Decryption
        </Badge>
        <h1 className="text-xl font-semibold text-fg">Decrypting transfer...</h1>
        <div className="rounded-md border border-border bg-surface-subtle p-4">
          <ProgressBar
            label={state.label}
            value={state.completedChunks}
            max={Math.max(1, state.totalChunks)}
          />
        </div>
      </Card>
    );
  }

  return (
    <Card variant="danger" padding="lg" className="space-y-3">
      <Badge variant="danger" size="sm">
        Decryption Failed
      </Badge>
      <h1 className="text-xl font-semibold text-fg">
        Unable to verify or decrypt transfer
      </h1>
      <AlertBanner variant="danger">{state.message}</AlertBanner>
    </Card>
  );
}
