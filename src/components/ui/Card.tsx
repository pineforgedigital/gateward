import type { ReactNode } from "react";

export type CardVariant =
  | "default"
  | "subtle"
  | "elevated"
  | "accent"
  | "warning"
  | "danger";

export type CardPadding = "none" | "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default: "border-border bg-surface",
  subtle: "border-border bg-surface-subtle",
  elevated: "border-border bg-elevated",
  accent: "border-accent/40 bg-surface",
  warning: "border-warning/40 bg-surface",
  danger: "border-danger/40 bg-surface",
};

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: "p-0",
  sm: "p-4",
  md: "p-5 sm:p-6",
  lg: "p-6 sm:p-8",
};

export interface CardProps {
  variant?: CardVariant;
  padding?: CardPadding;
  className?: string;
  children: ReactNode;
}

export function Card({
  variant = "default",
  padding = "md",
  className = "",
  children,
}: CardProps) {
  return (
    <div
      className={`rounded-lg border ${VARIANT_CLASSES[variant]} ${PADDING_CLASSES[padding]} ${className}`}
    >
      {children}
    </div>
  );
}

export interface CardSlotProps {
  className?: string;
  children: ReactNode;
}

export function CardHeader({ className = "", children }: CardSlotProps) {
  return <div className={`space-y-1.5 ${className}`}>{children}</div>;
}

export function CardTitle({ className = "", children }: CardSlotProps) {
  return (
    <h2 className={`text-lg font-semibold text-fg sm:text-xl ${className}`}>
      {children}
    </h2>
  );
}

export function CardDescription({ className = "", children }: CardSlotProps) {
  return (
    <p className={`text-sm leading-relaxed text-fg-secondary ${className}`}>
      {children}
    </p>
  );
}

export function CardContent({ className = "", children }: CardSlotProps) {
  return <div className={className}>{children}</div>;
}

export function CardFooter({ className = "", children }: CardSlotProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 ${className}`}
    >
      {children}
    </div>
  );
}
