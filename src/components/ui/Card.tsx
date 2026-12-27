import type { ReactNode } from "react";

export type CardVariant =
  | "default"
  | "subtle"
  | "warm"
  | "elevated"
  | "accent"
  | "warning"
  | "danger";

export type CardPadding = "none" | "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default: "border-border/90 bg-surface gw-shadow-card",
  subtle: "border-border/90 bg-surface-subtle",
  warm: "border-border/90 bg-surface-subtle",
  elevated: "border-border/90 bg-surface gw-shadow-elevated",
  accent: "border-accent/30 bg-surface gw-shadow-card",
  warning: "border-warning/30 bg-surface gw-shadow-card",
  danger: "border-danger/30 bg-surface gw-shadow-card",
};

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: "p-0",
  sm: "p-4 sm:p-5",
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
      className={`rounded-xl border ${VARIANT_CLASSES[variant]} ${PADDING_CLASSES[padding]} ${className}`}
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
  const isHorizontalFlex =
    /\bflex\b/.test(className) && !/\bflex-col\b/.test(className);
  return (
    <div className={`${isHorizontalFlex ? "" : "space-y-1.5 "}${className}`}>
      {children}
    </div>
  );
}

export interface CardTitleProps extends CardSlotProps {
  as?: "h1" | "h2" | "h3";
}

export function CardTitle({
  as = "h2",
  className = "",
  children,
}: CardTitleProps) {
  const Tag = as;
  return (
    <Tag
      className={`font-display text-lg font-semibold tracking-tight text-fg sm:text-xl ${className}`}
    >
      {children}
    </Tag>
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
