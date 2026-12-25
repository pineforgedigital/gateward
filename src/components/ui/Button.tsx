import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { SpinnerIcon } from "@/components/ui/icons";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger";

export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-transparent bg-accent text-accent-fg font-semibold gw-shadow-button hover:bg-accent-hover active:scale-[0.99]",
  secondary:
    "border border-border bg-surface text-fg font-medium shadow-2xs hover:bg-surface-subtle hover:border-border-strong active:scale-[0.99]",
  outline:
    "border border-border bg-transparent text-fg-secondary font-medium hover:bg-surface hover:text-fg hover:border-border-strong active:scale-[0.99]",
  ghost:
    "border border-transparent bg-transparent text-fg-secondary font-medium hover:bg-surface-subtle hover:text-fg active:scale-[0.99]",
  danger:
    "border border-danger/30 bg-danger-soft text-danger-fg font-semibold hover:bg-danger/15 hover:border-danger/50 active:scale-[0.99]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 rounded-lg px-3 text-xs gap-1.5",
  md: "h-9 rounded-lg px-4 text-sm gap-2",
  lg: "h-10.5 rounded-lg px-5 text-sm gap-2",
  icon: "h-8 w-8 rounded-lg p-0",
};

export function buttonStyles({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
}: ButtonStyleOptions = {}): string {
  return [
    "inline-flex items-center justify-center whitespace-nowrap transition-all duration-150",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    "disabled:pointer-events-none disabled:opacity-45 cursor-pointer",
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    fullWidth ? "w-full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  loadingLabel?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "primary",
      size = "md",
      fullWidth = false,
      loading = false,
      loadingLabel,
      leftIcon,
      rightIcon,
      disabled,
      className = "",
      type = "button",
      children,
      ...rest
    },
    ref,
  ) {
    const isDisabled = Boolean(disabled || loading);

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={buttonStyles({ variant, size, fullWidth, className })}
        {...rest}
      >
        {loading ? <SpinnerIcon className="h-3.5 w-3.5 shrink-0" /> : leftIcon}
        {loading && size === "icon" && !loadingLabel ? null : (
          <span>{loading && loadingLabel ? loadingLabel : children}</span>
        )}
        {!loading ? rightIcon : null}
      </button>
    );
  },
);
