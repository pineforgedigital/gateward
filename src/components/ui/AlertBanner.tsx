import type { ReactNode } from "react";
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  CloseIcon,
  InfoIcon,
} from "@/components/ui/icons";

export type AlertBannerVariant =
  | "neutral"
  | "info"
  | "success"
  | "warning"
  | "danger";

const VARIANT_CLASSES: Record<AlertBannerVariant, string> = {
  neutral: "border-border bg-canvas text-fg-secondary",
  info: "border-border bg-surface text-accent shadow-2xs",
  success: "border-success/25 bg-success-soft/70 text-success-fg",
  warning: "border-warning/30 bg-warning-soft/80 text-warning-fg",
  danger: "border-danger/30 bg-danger-soft/80 text-danger-fg",
};

function renderAlertIcon(variant: AlertBannerVariant) {
  const cls = "mt-0.5 h-4 w-4 shrink-0";
  if (variant === "success") return <CheckCircleIcon className={cls} />;
  if (variant === "warning") return <AlertTriangleIcon className={cls} />;
  if (variant === "danger") return <AlertCircleIcon className={cls} />;
  return <InfoIcon className={cls} />;
}

export interface AlertBannerProps {
  variant?: AlertBannerVariant;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

export function AlertBanner({
  variant = "info",
  title,
  children,
  action,
  onDismiss,
  className = "",
}: AlertBannerProps) {
  const role =
    variant === "danger" || variant === "warning" ? "alert" : "status";

  return (
    <div
      role={role}
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs leading-relaxed ${VARIANT_CLASSES[variant]} ${className}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        {renderAlertIcon(variant)}
        <div className="min-w-0 space-y-1">
          {title && <p className="font-semibold text-fg">{title}</p>}
          <div className="text-fg-secondary">{children}</div>
        </div>
      </div>

      {(action || onDismiss) && (
        <div className="flex shrink-0 items-center gap-2">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss notification"
              className="cursor-pointer rounded-md p-1 text-muted hover:bg-surface hover:text-fg"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
