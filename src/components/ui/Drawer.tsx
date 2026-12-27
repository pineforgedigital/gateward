"use client";

import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "@/components/ui/icons";
import { useDialogFocusTrap } from "@/lib/ui/focus-trap";

const DRAWER_SIZE_CLASSES = {
  sm: "w-[88vw] max-w-sm sm:w-full",
  md: "w-full max-w-md",
  lg: "w-full max-w-xl",
} as const;

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  side?: "left" | "right";
  size?: keyof typeof DRAWER_SIZE_CLASSES;
  eyebrow?: string;
  title: string;
  description?: string;
  headerContent?: ReactNode;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

export function Drawer({
  isOpen,
  onClose,
  side = "right",
  size = "sm",
  eyebrow,
  title,
  description,
  headerContent,
  closeOnBackdrop = true,
  closeOnEscape = true,
  footer,
  children,
}: DrawerProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap({
    isOpen,
    containerRef: panelRef,
    closeOnEscape,
    onClose,
  });

  if (!isOpen) {
    return null;
  }

  const drawerContent = (
    <div
      className={`fixed inset-0 z-50 flex bg-fg/25 backdrop-blur-xs ${
        side === "left" ? "justify-start" : "justify-end"
      }`}
      onClick={() => {
        if (closeOnBackdrop) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full ${DRAWER_SIZE_CLASSES[size]} flex-col bg-surface text-fg gw-shadow-elevated focus:outline-none ${
          side === "left"
            ? "gw-animate-drawer-left border-r border-border"
            : "gw-animate-drawer-right border-l border-border"
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          {headerContent ? (
            <div className="min-w-0 flex-1">
              {headerContent}
              <h2 id={titleId} className="sr-only">
                {title}
              </h2>
            </div>
          ) : (
            <div className="min-w-0 space-y-0.5">
              {eyebrow && (
                <p className="text-xs font-medium text-accent">{eyebrow}</p>
              )}
              <h2
                id={titleId}
                className="font-display text-base font-semibold tracking-[-0.02em] text-fg"
              >
                {title}
              </h2>
              {description && (
                <p id={descriptionId} className="text-xs text-muted">
                  {description}
                </p>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">{children}</div>

        {footer ? (
          <div className="border-t border-border px-5 py-4">{footer}</div>
        ) : null}
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(drawerContent, document.body)
    : drawerContent;
}
