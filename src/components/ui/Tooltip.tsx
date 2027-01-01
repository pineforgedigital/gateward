"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface TooltipProps {
  children: ReactNode;
  content: string;
  title?: string;
  icon?: ReactNode;
  enabled?: boolean;
  side?: "top" | "bottom";
  align?: "center" | "start" | "end";
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

const HOVER_OPEN_DELAY_MS = 100;
const HOVER_CLOSE_DELAY_MS = 150;

export function Tooltip({
  children,
  content,
  title,
  icon,
  enabled = true,
  side = "top",
  align = "center",
  actionLabel,
  onAction,
  className = "",
}: TooltipProps) {
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  if (prevEnabled !== enabled) {
    setPrevEnabled(enabled);
    if (!enabled) {
      setOpen(false);
      setPinned(false);
    }
  }
  const [resolvedSide, setResolvedSide] = useState<"top" | "bottom">(side);
  const [resolvedAlign, setResolvedAlign] = useState<"center" | "start" | "end">(
    align,
  );
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  function clearTimers() {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function updatePlacement() {
    const el = wrapperRef.current;
    if (!el || typeof window === "undefined") {
      setResolvedSide(side);
      setResolvedAlign(align);
      return;
    }
    const rect = el.getBoundingClientRect();
    let nextSide: "top" | "bottom" = side;
    if (side === "top" && rect.top < 150) {
      nextSide = "bottom";
    } else if (side === "bottom" && window.innerHeight - rect.bottom < 150) {
      nextSide = "top";
    }

    let nextAlign: "center" | "start" | "end" = align;
    if (rect.left < 160) {
      nextAlign = "start";
    } else if (window.innerWidth - rect.right < 160) {
      nextAlign = "end";
    }

    setResolvedSide(nextSide);
    setResolvedAlign(nextAlign);
  }

  function showTooltip() {
    updatePlacement();
    setOpen(true);
  }

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      clearTimers();
    }
  }, [enabled]);

  useEffect(() => {
    if (!open || !enabled) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        clearTimers();
        setPinned(false);
        setOpen(false);
      }
    }

    function handleMouseDown(event: MouseEvent) {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        clearTimers();
        setPinned(false);
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handleMouseDown);
    };
  }, [open, enabled]);

  if (!enabled) {
    return <>{children}</>;
  }

  const hasAction = Boolean(actionLabel && onAction);
  const verticalClass =
    resolvedSide === "bottom" ? "top-full pt-2" : "bottom-full pb-2";
  const horizontalClass =
    resolvedAlign === "start"
      ? "left-0"
      : resolvedAlign === "end"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  function handleMouseEnter() {
    clearTimers();
    openTimerRef.current = window.setTimeout(() => {
      showTooltip();
      openTimerRef.current = null;
    }, HOVER_OPEN_DELAY_MS);
  }

  function handleMouseLeave() {
    clearTimers();
    if (!pinned) {
      closeTimerRef.current = window.setTimeout(() => {
        setOpen(false);
        closeTimerRef.current = null;
      }, HOVER_CLOSE_DELAY_MS);
    }
  }

  return (
    <span
      ref={wrapperRef}
      tabIndex={0}
      aria-describedby={open ? tipId : undefined}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={() => {
        clearTimers();
        showTooltip();
      }}
      onBlur={(e) => {
        if (!wrapperRef.current?.contains(e.relatedTarget as Node | null)) {
          clearTimers();
          setPinned(false);
          setOpen(false);
        }
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("[data-tooltip-popover]")) {
          return;
        }
        e.preventDefault();
        clearTimers();
        if (open && pinned) {
          setPinned(false);
          setOpen(false);
        } else {
          setPinned(true);
          showTooltip();
        }
      }}
      onKeyDown={(e) => {
        if (e.target !== wrapperRef.current) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          clearTimers();
          if (open && pinned) {
            setPinned(false);
            setOpen(false);
          } else {
            setPinned(true);
            showTooltip();
          }
        }
      }}
      className={`relative inline-flex cursor-not-allowed rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${className}`}
    >
      {children}

      {open && (
        <span
          data-tooltip-popover=""
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          className={`absolute z-40 ${verticalClass} ${horizontalClass}`}
        >
          <span
            id={tipId}
            role={hasAction ? "note" : "tooltip"}
            className="block w-64 max-w-[calc(100vw-2rem)] cursor-default rounded-xl border border-border-strong bg-surface p-3 text-left text-xs font-normal leading-relaxed text-fg-secondary gw-shadow-elevated"
          >
            {title && (
              <span className="mb-1 flex items-center gap-1.5">
                {icon}
                <span className="text-xs font-semibold text-fg">{title}</span>
              </span>
            )}
            <span className="block">{content}</span>
            {hasAction && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  clearTimers();
                  setPinned(false);
                  setOpen(false);
                  onAction?.();
                }}
                className="mt-2 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:text-accent-hover focus-visible:outline-none focus-visible:underline"
              >
                {actionLabel}
              </button>
            )}
          </span>
        </span>
      )}
    </span>
  );
}
