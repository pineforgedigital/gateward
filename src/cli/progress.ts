export interface CliProgressSample {
  action: string;
  completedChunks: number;
  totalChunks: number;
  transferredBytes: number;
  totalBytes: number;
  elapsedMs: number;
}

export interface CliProgressReporter {
  update: (completedChunks: number, transferredBytes: number) => void;
  finish: (label?: string) => void;
}

/**
 * Formats a byte count into concise human-readable IEC units for CLI progress telemetry.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KiB", "MiB", "GiB"] as const;
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  const precision = unitIdx === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[unitIdx]}`;
}

/**
 * Formats seconds into compact CLI ETA strings (e.g., 12s, 2m 05s).
 */
export function formatDurationSeconds(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return "0s";
  }
  const rounded = Math.ceil(totalSeconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (mins === 0) {
    return `${secs}s`;
  }
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

/**
 * Formats a single-line chunked progress readout with percentage, bytes, speed, and ETA.
 */
export function formatProgressLine(sample: CliProgressSample): string {
  const safeTotalBytes = Math.max(1, sample.totalBytes);
  const clampedBytes = Math.min(Math.max(0, sample.transferredBytes), safeTotalBytes);
  const pct = Math.min(100, Math.round((clampedBytes / safeTotalBytes) * 100));

  const elapsedSec = Math.max(0.001, sample.elapsedMs / 1000);
  const bytesPerSec = clampedBytes / elapsedSec;
  const mbPerSec = bytesPerSec / (1024 * 1024);
  const speedText =
    bytesPerSec > 0 ? `${mbPerSec.toFixed(mbPerSec >= 10 ? 1 : 2)} MiB/s` : "-- MiB/s";

  const remainingBytes = Math.max(0, safeTotalBytes - clampedBytes);
  const etaText =
    remainingBytes === 0
      ? "0s"
      : bytesPerSec > 0
        ? formatDurationSeconds(remainingBytes / bytesPerSec)
        : "--";

  const chunkLabel =
    sample.totalChunks > 1
      ? ` chunk ${Math.min(sample.completedChunks, sample.totalChunks)}/${sample.totalChunks}`
      : "";

  return `${sample.action}: ${pct}% (${formatBytes(clampedBytes)}/${formatBytes(sample.totalBytes)})${chunkLabel} · ${speedText} · ETA ${etaText}`;
}

/**
 * Creates a chunked progress reporter that writes updates strictly to stderr
 * only when enabled (typically interactive TTY runs without --json / --stdout).
 */
export function createCliProgressReporter(options: {
  action: string;
  enabled: boolean;
  totalChunks: number;
  totalBytes: number;
  write?: (chunk: string) => void;
  now?: () => number;
}): CliProgressReporter {
  if (!options.enabled) {
    return {
      update: () => {},
      finish: () => {},
    };
  }

  const writeFn = options.write ?? ((chunk: string) => process.stderr.write(chunk));
  const nowFn = options.now ?? (() => Date.now());
  const startedAt = nowFn();
  let lastLineLength = 0;

  function render(line: string, final: boolean) {
    const padding =
      line.length < lastLineLength ? " ".repeat(lastLineLength - line.length) : "";
    lastLineLength = final ? 0 : line.length;
    writeFn(`\r${line}${padding}${final ? "\n" : ""}`);
  }

  return {
    update(completedChunks: number, transferredBytes: number) {
      const line = formatProgressLine({
        action: options.action,
        completedChunks,
        totalChunks: options.totalChunks,
        transferredBytes,
        totalBytes: options.totalBytes,
        elapsedMs: nowFn() - startedAt,
      });
      render(line, false);
    },
    finish(label?: string) {
      const line = formatProgressLine({
        action: label ?? options.action,
        completedChunks: options.totalChunks,
        totalChunks: options.totalChunks,
        transferredBytes: options.totalBytes,
        totalBytes: options.totalBytes,
        elapsedMs: nowFn() - startedAt,
      });
      render(line, true);
    },
  };
}
