"use client";

import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { SendSomethingBackCallout } from "@/components/reveal/SendSomethingBackCallout";
import type { RevealViewState } from "@/components/reveal/types";
import { RequestNewLinkHelper } from "@/components/shared/RequestNewLinkHelper";
import { TransferProgressPanel } from "@/components/shared/TransferProgressPanel";
import { AlertBanner, Badge, Button, Card, ProgressBar } from "@/components/ui";
import { formatRecipientMessage } from "@/lib/i18n/recipient";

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
  showConversionHook?: boolean;
  onRetryDownload?: () => void;
  onRetryReveal?: () => void;
}

export function RevealStatusCard({
  state,
  transferId,
  showConversionHook = false,
  onRetryDownload,
  onRetryReveal,
}: RevealStatusCardProps) {
  const { t } = useRecipientLocale();
  const s = t.reveal.status;

  if (state.kind === "initializing") {
    return (
      <Card padding="lg">
        <ProgressBar
          label={s.checkingKey}
          live="polite"
          indeterminate
        />
      </Card>
    );
  }

  if (state.kind === "missing_key") {
    return (
      <Card variant="warning" padding="lg" className="space-y-4 gw-shadow-hero">
        <Badge variant="warning" size="sm">
          {s.incompleteLinkBadge}
        </Badge>
        <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">{s.missingKeyHeading}</h1>
        <p className="text-sm leading-relaxed text-fg-secondary">
          {s.missingKeyBeforeHash}{" "}
          <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-xs text-fg">
            #
          </code>{" "}
          {s.missingKeyAfterHash}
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
      <Card padding="lg" className="space-y-4 gw-shadow-hero">
        <Badge variant="neutral" size="sm">
          {s.unavailableBadge}
        </Badge>
        <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">{s.unavailableHeading}</h1>
        <p className="text-sm leading-relaxed text-fg-secondary">
          {s.unavailableIntro}
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg-secondary">
          <li>{s.unavailableBulletExpired}</li>
          <li>{s.unavailableBulletSingleView}</li>
          <li>{s.unavailableBulletClosed}</li>
        </ul>
        <RequestNewLinkHelper
          kind="transfer"
          resourceId={transferId}
          reason="unavailable"
        />
        {showConversionHook && <SendSomethingBackCallout />}
      </Card>
    );
  }

  if (state.kind === "decrypting") {
    return (
      <Card padding="lg" className="space-y-4 border-t-2 border-t-accent gw-shadow-hero">
        <Badge variant="accent" size="sm" dot>
          {s.decryptingBadge}
        </Badge>
        <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">{s.decryptingHeading}</h1>
        <TransferProgressPanel
          label={state.label}
          completedChunks={state.completedChunks}
          totalChunks={Math.max(1, state.totalChunks)}
          telemetry={state.telemetry}
        />
        <p className="text-xs text-muted">{s.decryptingHint}</p>
      </Card>
    );
  }

  if (state.kind === "download_interrupted") {
    return (
      <Card variant="warning" padding="lg" className="space-y-4 gw-shadow-hero">
        <Badge variant="warning" size="sm">
          {s.interruptedBadge}
        </Badge>
        <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">
          {s.interruptedHeading}
        </h1>
        <AlertBanner variant="warning">{state.message}</AlertBanner>
        {onRetryDownload && (
          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-fg-secondary">
              {state.completedChunks > 0
                ? formatRecipientMessage(s.interruptedProgress, {
                    completed: state.completedChunks,
                    total: state.totalChunks,
                  })
                : s.interruptedKeyActive}
            </p>
            <Button
              type="button"
              variant="primary"
              size="md"
              className="w-full sm:w-auto"
              onClick={onRetryDownload}
            >
              {t.common.retryRemainingChunks}
            </Button>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card variant="danger" padding="lg" className="space-y-4 gw-shadow-hero">
      <Badge variant="danger" size="sm">
        {s.failedBadge}
      </Badge>
      <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">{s.failedHeading}</h1>
      <AlertBanner variant="danger">{state.message}</AlertBanner>
      {onRetryReveal && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onRetryReveal}
          >
            Try again
          </Button>
        </div>
      )}
      <RequestNewLinkHelper
        kind="transfer"
        resourceId={transferId}
        reason="unavailable"
      />
    </Card>
  );
}
