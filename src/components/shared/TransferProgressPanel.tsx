"use client";

import { AlertBanner, Badge, Button, ProgressBar } from "@/components/ui";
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
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isOffline ? (
            <Badge variant="warning" size="sm">
              Offline — waiting to reconnect
            </Badge>
          ) : isPaused ? (
            <Badge variant="warning" size="sm">
              Paused
            </Badge>
          ) : isRetrying ? (
            <Badge variant="warning" size="sm">
              Retrying part {(telemetry?.retryingChunkIndex ?? 0) + 1} (
              {telemetry?.retryAttempt}/{telemetry?.maxRetries})
            </Badge>
          ) : telemetry?.isSlowNetwork ? (
            <Badge variant="info" size="sm">
              Slow connection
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
                  Resume
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onPause}
                >
                  Pause
                </Button>
              ))}
            {onCancel && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onCancel}
              >
                Cancel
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
        <AlertBanner variant="warning">
          Connection lost — your progress is safely paused in memory and will
          resume automatically as soon as your network reconnects.
        </AlertBanner>
      ) : isPaused ? (
        <p className="text-xs text-muted">
          Transfer paused. Keep this tab open and click Resume whenever
          you&apos;re ready to finish remaining parts.
        </p>
      ) : telemetry?.isSlowNetwork ? (
        <p className="text-xs text-muted">
          Slow network detected — large files stay encrypted in your browser
          while parts finish. Keep this tab open until complete.
        </p>
      ) : null}
    </div>
  );
}
