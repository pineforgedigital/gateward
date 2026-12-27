import type { ReactNode } from "react";

export type BadgeVariant =
  | "neutral"
  | "accent"
  | "sage"
  | "bronze"
  | "success"
  | "warning"
  | "danger"
  | "info";
export type BadgeSize = "sm" | "md";

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-surface-subtle text-fg-secondary ring-1 ring-inset ring-border",
  accent: "bg-accent-soft text-accent ring-1 ring-inset ring-accent/20",
  sage: "bg-accent-soft text-accent ring-1 ring-inset ring-accent/20",
  bronze: "bg-surface-subtle text-fg-secondary ring-1 ring-inset ring-border",
  success: "bg-success-soft text-success-fg ring-1 ring-inset ring-success/20",
  warning: "bg-warning-soft text-warning-fg ring-1 ring-inset ring-warning/25",
  danger: "bg-danger-soft text-danger-fg ring-1 ring-inset ring-danger/20",
  info: "bg-info-soft text-info-fg ring-1 ring-inset ring-info/20",
};

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-muted",
  accent: "bg-accent",
  sage: "bg-accent",
  bronze: "bg-muted",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

const SIZE_CLASSES: Record<BadgeSize, string> = {
  sm: "px-2 py-0.5 text-[11px]",
  md: "px-2.5 py-0.5 text-xs",
};

export interface BadgeProps {
  variant?: BadgeVariant;
  size?: BadgeSize;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}

export function Badge({
  variant = "neutral",
  size = "md",
  dot = false,
  className = "",
  children,
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-sans font-medium ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 rounded-full ${DOT_CLASSES[variant]}`}
        />
      )}
      <span>{children}</span>
    </span>
  );
}

export type TransferStatusKind =
  | "active"
  | "viewed"
  | "burn_after_view"
  | "expired"
  | "burned"
  | "locked"
  | "unlocked"
  | "pending"
  | "verified";

const STATUS_META: Record<
  TransferStatusKind,
  { variant: BadgeVariant; defaultLabel: string; dot: boolean }
> = {
  active: { variant: "success", defaultLabel: "Active", dot: true },
  viewed: { variant: "info", defaultLabel: "Viewed", dot: true },
  burn_after_view: {
    variant: "warning",
    defaultLabel: "Burn after view",
    dot: true,
  },
  expired: { variant: "neutral", defaultLabel: "Expired", dot: false },
  burned: { variant: "danger", defaultLabel: "Burned", dot: true },
  locked: { variant: "neutral", defaultLabel: "Locked", dot: true },
  unlocked: { variant: "success", defaultLabel: "Unlocked", dot: true },
  pending: { variant: "warning", defaultLabel: "Pending", dot: true },
  verified: { variant: "success", defaultLabel: "Verified", dot: true },
};

export interface StatusBadgeProps {
  status: TransferStatusKind;
  label?: string;
  size?: BadgeSize;
  className?: string;
}

const NORMALIZED_STATUS_LABELS = new Set([
  "active",
  "viewed",
  "expired",
  "burned",
  "closed",
  "locked",
  "unlocked",
  "pending",
  "verified",
]);

function normalizeStatusLabel(
  label: string | undefined,
  defaultLabel: string,
): string {
  if (!label) return defaultLabel;
  if (NORMALIZED_STATUS_LABELS.has(label)) {
    return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
  }
  return label;
}

export function StatusBadge({
  status,
  label,
  size = "sm",
  className = "",
}: StatusBadgeProps) {
  const meta = STATUS_META[status];
  return (
    <Badge
      variant={meta.variant}
      size={size}
      dot={meta.dot}
      className={className}
    >
      {normalizeStatusLabel(label, meta.defaultLabel)}
    </Badge>
  );
}
