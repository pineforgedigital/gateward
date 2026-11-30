"use client";

import { useOptionalRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { AlertBanner, Badge, Button, ProgressBar } from "@/components/ui";
import { formatRecipientMessage, RECIPIENT_MESSAGES } from "@/lib/i18n/recipient";
import {
  formatTelemetryDetail,
  type TransferTelemetrySnapshot,
} from "@/lib/transfers/resilient-transfer";

interface TransferProgressPanelProps {
  label: string;
  completedChunks: number;
  totalChunks: number;
  indeterminate?: boolean;
  telemetry?: TransferTelemetrySnapshot | null;
  canPause?: boolean;
  onPause?: () => void;
  onResume?: () => void;
  onCancel?: () => void;
}

export function TransferProgressPanel({
  label,
  completedChunks,
  totalChunks,
  indeterminate = false,
  telemetry = null,
  canPause = false,
  onPause,
  onResume,
  onCancel,
}: TransferProgressPanelProps) {
  const localeCtx = useOptionalRecipientLocale();
  const t = localeCtx?.t ?? RECIPIENT_MESSAGES.en;

  const isPaused = Boolean(telemetry?.paused);
  const isOffline = Boolean(telemetry?.offline);
  const isRetrying =
    telemetry !== null && telemetry.retryingChunkIndex !== null;

  const variant =
    isOffline || isPaused || isRetrying ? "warning" : "accent";

  const detailText =
    telemetry && !indeterminate
      ? formatTelemetryDetail(telemetry)
      : undefined;

  return (
    <div
      className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4"
      aria-live="polite"
      aria-atomic="false"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isOffline ? (
            <Badge variant="warning" size="sm">
              {t.progress.offlineBadge}
            </Badge>
          ) : isPaused ? (
            <Badge variant="warning" size="sm">
              {t.progress.pausedBadge}
            </Badge>
          ) : isRetrying ? (
            <Badge variant="warning" size="sm">
              {formatRecipientMessage(t.progress.retryingBadge, {
                part: (telemetry?.retryingChunkIndex ?? 0) + 1,
                attempt: telemetry?.retryAttempt ?? 1,
                max: telemetry?.maxRetries ?? 1,
              })}
            </Badge>
          ) : telemetry?.isSlowNetwork ? (
            <Badge variant="info" size="sm">
              {t.progress.slowConnectionBadge}
            </Badge>
          ) : null}
        </div>

        {(canPause || onCancel) && !indeterminate && (
          <div className="flex flex-wrap items-center gap-1.5">
            {canPause &&
              (isPaused ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={onResume}
                >
                  {t.common.resume}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onPause}
                >
                  {t.common.pause}
                </Button>
              ))}
            {onCancel && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onCancel}
              >
                {t.common.cancel}
              </Button>
            )}
          </div>
        )}
      </div>

      <ProgressBar
        label={label}
        detail={detailText}
        value={completedChunks}
        max={Math.max(1, totalChunks)}
        indeterminate={indeterminate}
        variant={variant}
      />

      {isOffline ? (
        <AlertBanner variant="warning">{t.progress.offlineAlert}</AlertBanner>
      ) : isPaused ? (
        <p className="text-xs text-muted">{t.progress.pausedHint}</p>
      ) : telemetry?.isSlowNetwork ? (
        <p className="text-xs text-muted">{t.progress.slowHint}</p>
      ) : null}
    </div>
  );
}
