import type { ReactNode } from "react";

export type BadgeVariant = "neutral" | "accent" | "warning" | "danger" | "info";
export type BadgeSize = "sm" | "md";

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "border-border bg-elevated text-fg-secondary",
  accent: "border-accent/40 bg-accent/10 text-accent",
  warning: "border-warning/40 bg-warning/10 text-warning-fg",
  danger: "border-danger/40 bg-danger/10 text-danger-fg",
  info: "border-info/40 bg-info/10 text-info-fg",
};

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-muted",
  accent: "bg-accent",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

const SIZE_CLASSES: Record<BadgeSize, string> = {
  sm: "px-1.5 py-0.5 text-[10px]",
  md: "px-2 py-0.5 text-[11px]",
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
      className={`inline-flex items-center gap-1.5 rounded border font-mono font-semibold tracking-wide uppercase ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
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
  active: { variant: "accent", defaultLabel: "Active", dot: true },
  viewed: { variant: "info", defaultLabel: "Viewed", dot: true },
  burn_after_view: {
    variant: "warning",
    defaultLabel: "Burn After View",
    dot: true,
  },
  expired: { variant: "neutral", defaultLabel: "Expired", dot: false },
  burned: { variant: "danger", defaultLabel: "Burned", dot: true },
  locked: { variant: "neutral", defaultLabel: "Locked", dot: true },
  unlocked: { variant: "accent", defaultLabel: "Unlocked", dot: true },
  pending: { variant: "warning", defaultLabel: "Pending", dot: true },
  verified: { variant: "accent", defaultLabel: "Verified", dot: true },
};

export interface StatusBadgeProps {
  status: TransferStatusKind;
  label?: string;
  size?: BadgeSize;
  className?: string;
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
      {label ?? meta.defaultLabel}
    </Badge>
  );
}
