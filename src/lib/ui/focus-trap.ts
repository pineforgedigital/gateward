"use client";

import { useEffect, useId, useRef, type RefObject } from "react";
import { acquireBodyScrollLock } from "@/components/ui/scroll-lock";

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
  "details > summary:first-of-type",
  '[contenteditable="true"]',
].join(", ");

export interface DialogStack {
  push: (id: string) => void;
  remove: (id: string) => void;
  isTopmost: (id: string) => boolean;
  size: () => number;
}

/**
 * Tracks stacked open dialogs (e.g., a Modal opened over a Drawer) so Escape
 * and Tab traps only operate on the topmost active dialog.
 */
export function createDialogStack(): DialogStack {
  const stack: string[] = [];

  return {
    push(id: string) {
      const idx = stack.indexOf(id);
      if (idx !== -1) {
        stack.splice(idx, 1);
      }
      stack.push(id);
    },
    remove(id: string) {
      const idx = stack.indexOf(id);
      if (idx !== -1) {
        stack.splice(idx, 1);
      }
    },
    isTopmost(id: string) {
      return stack.length > 0 && stack[stack.length - 1] === id;
    },
    size() {
      return stack.length;
    },
  };
}

export const activeDialogStack = createDialogStack();

let lastExternalFocus: HTMLElement | null = null;
let focusTrackerAttached = false;

function ensureExternalFocusTracker(): void {
  if (focusTrackerAttached || typeof document === "undefined") {
    return;
  }
  focusTrackerAttached = true;
  document.addEventListener(
    "focusin",
    (event) => {
      if (activeDialogStack.size() === 0 && event.target instanceof HTMLElement) {
        lastExternalFocus = event.target;
      }
    },
    true,
  );
}

/**
 * Computes the next focusable element index when wrapping Tab / Shift+Tab
 * inside a dialog container.
 */
export function computeWrappedFocusIndex(
  currentIndex: number,
  totalCount: number,
  shiftKey: boolean,
): number {
  if (totalCount <= 0) {
    return -1;
  }
  if (currentIndex < 0 || currentIndex >= totalCount) {
    return shiftKey ? totalCount - 1 : 0;
  }
  return (currentIndex + (shiftKey ? -1 : 1) + totalCount) % totalCount;
}

function isElementVisibleForFocus(element: HTMLElement): boolean {
  if (element.hasAttribute("hidden")) return false;
  if (element.getAttribute("aria-hidden") === "true") return false;
  if (element.closest('[aria-hidden="true"], [hidden]')) return false;

  if (typeof window !== "undefined") {
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    if (element.offsetParent === null && style.position !== "fixed") {
      return false;
    }
  }
  return true;
}

/**
 * Returns visible, keyboard-tabbable elements within a dialog container.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  );
  return candidates.filter((el) => {
    if (el.tabIndex < 0) return false;
    return isElementVisibleForFocus(el);
  });
}

export interface UseDialogFocusTrapOptions {
  isOpen: boolean;
  containerRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  closeOnEscape?: boolean;
  preventClose?: boolean;
  onClose: () => void;
}

/**
 * Traps Tab/Shift+Tab focus within an open dialog, handles Escape only for the
 * topmost dialog in the active stack, locks body scroll, and restores focus to
 * the trigger element on close.
 */
export function useDialogFocusTrap({
  isOpen,
  containerRef,
  initialFocusRef,
  closeOnEscape = true,
  preventClose = false,
  onClose,
}: UseDialogFocusTrapOptions): void {
  const dialogId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;

    ensureExternalFocusTracker();

    const panel = containerRef.current;
    const activeAtMount =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousFocused =
      activeAtMount && panel && panel.contains(activeAtMount)
        ? lastExternalFocus
        : activeAtMount;

    activeDialogStack.push(dialogId);
    const releaseScrollLock = acquireBodyScrollLock();

    if (panel) {
      const initialTarget = initialFocusRef?.current;
      const autoFocusTarget = panel.querySelector<HTMLElement>(
        '[data-dialog-autofocus="true"]:not([disabled])',
      );
      if (
        initialTarget &&
        initialTarget.isConnected &&
        panel.contains(initialTarget)
      ) {
        if (document.activeElement !== initialTarget) {
          initialTarget.focus();
        }
      } else if (
        autoFocusTarget &&
        isElementVisibleForFocus(autoFocusTarget)
      ) {
        if (document.activeElement !== autoFocusTarget) {
          autoFocusTarget.focus();
        }
      } else if (!panel.contains(document.activeElement)) {
        const focusables = getFocusableElements(panel);
        if (focusables.length > 0) {
          focusables[0]!.focus();
        } else {
          panel.focus();
        }
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (!activeDialogStack.isTopmost(dialogId)) {
        return;
      }

      if (event.key === "Escape") {
        if (closeOnEscape && !preventClose) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const activePanel = containerRef.current;
      if (!activePanel) return;

      const focusables = getFocusableElements(activePanel);
      if (focusables.length === 0) {
        event.preventDefault();
        activePanel.focus();
        return;
      }

      const activeElement =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const currentIndex = activeElement ? focusables.indexOf(activeElement) : -1;

      if (currentIndex === -1 || !activePanel.contains(activeElement)) {
        event.preventDefault();
        const nextIndex = computeWrappedFocusIndex(-1, focusables.length, event.shiftKey);
        focusables[nextIndex]?.focus();
        return;
      }

      const atFirst = currentIndex === 0;
      const atLast = currentIndex === focusables.length - 1;
      if ((event.shiftKey && atFirst) || (!event.shiftKey && atLast)) {
        event.preventDefault();
        const nextIndex = computeWrappedFocusIndex(
          currentIndex,
          focusables.length,
          event.shiftKey,
        );
        focusables[nextIndex]?.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      activeDialogStack.remove(dialogId);
      releaseScrollLock();
      if (previousFocused && previousFocused.isConnected) {
        previousFocused.focus();
      }
    };
  }, [
    isOpen,
    dialogId,
    containerRef,
    initialFocusRef,
    closeOnEscape,
    preventClose,
  ]);
}
