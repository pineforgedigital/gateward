export type ProgressBarVariant = "accent" | "warning" | "danger";

export interface ProgressBarProps {
  label: string;
  detail?: string;
  value?: number;
  max?: number;
  indeterminate?: boolean;
  variant?: ProgressBarVariant;
  live?: "off" | "polite";
  className?: string;
}

const VARIANT_CLASSES: Record<ProgressBarVariant, string> = {
  accent: "",
  warning: "gw-progress-warning",
  danger: "gw-progress-danger",
};

export function ProgressBar({
  label,
  detail,
  value = 0,
  max = 100,
  indeterminate = false,
  variant = "accent",
  live = "off",
  className = "",
}: ProgressBarProps) {
  const safeMax = max > 0 ? max : 100;
  const clampedValue = Math.max(0, Math.min(value, safeMax));
  const computedDetail =
    detail ??
    (indeterminate
      ? undefined
      : `${Math.round((clampedValue / safeMax) * 100)}%`);

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div
        role={live === "polite" ? "status" : undefined}
        aria-live={live === "polite" ? "polite" : undefined}
        className="flex items-center justify-between gap-2 text-xs"
      >
        <span className="font-medium text-fg-secondary">{label}</span>
        {computedDetail ? (
          <span className="font-sans text-[11px] tabular-nums text-muted">
            {computedDetail}
          </span>
        ) : null}
      </div>
      {indeterminate ? (
        <progress
          aria-label={label}
          className={`gw-progress gw-progress-indeterminate ${VARIANT_CLASSES[variant]}`}
        />
      ) : (
        <progress
          aria-label={label}
          value={clampedValue}
          max={safeMax}
          className={`gw-progress ${VARIANT_CLASSES[variant]}`}
        />
      )}
    </div>
  );
}
