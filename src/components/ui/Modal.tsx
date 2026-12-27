"use client";

import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "@/components/ui/icons";
import { useDialogFocusTrap } from "@/lib/ui/focus-trap";

export type ModalSize = "sm" | "md" | "lg" | "xl";

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-2xl",
};

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  eyebrow?: string;
  title: string;
  description?: string;
  size?: ModalSize;
  zIndexClassName?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  preventClose?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

export function Modal({
  isOpen,
  onClose,
  eyebrow,
  title,
  description,
  size = "md",
  zIndexClassName = "z-50",
  closeOnBackdrop = true,
  closeOnEscape = true,
  preventClose = false,
  footer,
  children,
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap({
    isOpen,
    containerRef: panelRef,
    closeOnEscape,
    preventClose,
    onClose,
  });

  if (!isOpen) {
    return null;
  }

  function handleBackdropClick() {
    if (closeOnBackdrop && !preventClose) {
      onClose();
    }
  }

  const modalContent = (
    <div
      className={`fixed inset-0 ${zIndexClassName} flex items-center justify-center bg-fg/25 p-4 backdrop-blur-xs`}
      onClick={handleBackdropClick}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`gw-animate-panel w-full ${SIZE_CLASSES[size]} max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-surface p-6 text-fg gw-shadow-elevated focus:outline-none`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            {eyebrow && (
              <p className="text-xs font-medium text-accent">{eyebrow}</p>
            )}
            <h2
              id={titleId}
              className="font-display text-lg font-semibold tracking-[-0.02em] text-fg"
            >
              {title}
            </h2>
            {description && (
              <p
                id={descriptionId}
                className="text-sm leading-relaxed text-fg-secondary"
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={preventClose}
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5">{children}</div>

        {footer ? (
          <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
}
