"use client";

import type { RevealViewState } from "@/components/reveal/types";
import { RequestNewLinkHelper } from "@/components/shared/RequestNewLinkHelper";
import { TransferProgressPanel } from "@/components/shared/TransferProgressPanel";
import { AlertBanner, Badge, Button, Card, ProgressBar } from "@/components/ui";

type RevealStatusState = Extract<
  RevealViewState,
  {
    kind:
      | "initializing"
      | "missing_key"
      | "unavailable"
      | "decrypting"
      | "download_interrupted"
      | "error";
  }
>;

interface RevealStatusCardProps {
  state: RevealStatusState;
  transferId?: string;
  onRetryDownload?: () => void;
}

export function RevealStatusCard({
  state,
  transferId,
  onRetryDownload,
}: RevealStatusCardProps) {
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
      <Card variant="warning" padding="lg" className="space-y-4">
        <Badge variant="warning" size="sm">
          Incomplete link
        </Badge>
        <h1 className="text-xl font-semibold text-fg">
          Decryption key missing from link
        </h1>
        <p className="text-sm leading-relaxed text-fg-secondary">
          Some messaging apps or email scanners trim everything after the{" "}
          <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-xs text-fg">
            #
          </code>{" "}
          symbol. Because Gateward never receives your decryption key, this page
          cannot open the files without the full link.
        </p>
        <RequestNewLinkHelper
          kind="transfer"
          resourceId={transferId}
          reason="missing_key"
        />
      </Card>
    );
  }

  if (state.kind === "unavailable") {
    return (
      <Card padding="lg" className="space-y-4">
        <Badge variant="neutral" size="sm">
          Transfer unavailable
        </Badge>
        <h1 className="text-xl font-semibold text-fg">
          No longer available
        </h1>
        <p className="text-sm leading-relaxed text-fg-secondary">
          This delivery cannot be opened. For your privacy, Gateward does not
          keep deleted files or reveal which rule closed the link:
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg-secondary">
          <li>Its scheduled expiration time may have passed</li>
          <li>It may have been a single-view delivery that was already opened</li>
          <li>The sender may have closed or replaced the link</li>
        </ul>
        <RequestNewLinkHelper
          kind="transfer"
          resourceId={transferId}
          reason="unavailable"
        />
      </Card>
    );
  }

  if (state.kind === "decrypting") {
    return (
      <Card padding="lg" className="space-y-4">
        <Badge variant="accent" size="sm" dot>
          Browser-only decryption
        </Badge>
        <h1 className="text-xl font-semibold text-fg">Opening your files...</h1>
        <TransferProgressPanel
          label={state.label}
          completedChunks={state.completedChunks}
          totalChunks={Math.max(1, state.totalChunks)}
          telemetry={state.telemetry}
        />
        <p className="text-xs text-muted">
          Everything is decrypted locally on your device. If your network briefly
          drops, interrupted parts retry automatically.
        </p>
      </Card>
    );
  }

  if (state.kind === "download_interrupted") {
    return (
      <Card variant="warning" padding="lg" className="space-y-4">
        <Badge variant="warning" size="sm">
          Connection interrupted
        </Badge>
        <h1 className="text-xl font-semibold text-fg">
          Your download paused before finishing
        </h1>
        <AlertBanner variant="warning">{state.message}</AlertBanner>
        {onRetryDownload && (
          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-fg-secondary">
              {state.completedChunks > 0
                ? `${state.completedChunks} of ${state.totalChunks} verified parts are already decrypted in memory.`
                : "Your decryption key is still active in this tab."}
            </p>
            <Button
              type="button"
              variant="primary"
              size="md"
              className="w-full sm:w-auto"
              onClick={onRetryDownload}
            >
              Retry remaining chunks
            </Button>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card variant="danger" padding="lg" className="space-y-3">
      <Badge variant="danger" size="sm">
        Decryption failed
      </Badge>
      <h1 className="text-xl font-semibold text-fg">
        Unable to verify or decrypt transfer
      </h1>
      <AlertBanner variant="danger">{state.message}</AlertBanner>
    </Card>
  );
}
