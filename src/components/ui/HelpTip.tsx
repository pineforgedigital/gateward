"use client";

import { useEffect, useId, useRef, useState } from "react";
import { HelpCircleIcon } from "@/components/ui/icons";

export interface HelpTipProps {
  title?: string;
  text: string;
  label?: string;
  side?: "top" | "bottom";
  align?: "center" | "start" | "end";
  className?: string;
}

const HOVER_OPEN_DELAY_MS = 200;

export function HelpTip({
  title,
  text,
  label = "More information",
  side = "top",
  align = "center",
  className = "",
}: HelpTipProps) {
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [resolvedSide, setResolvedSide] = useState<"top" | "bottom">(side);
  const [resolvedAlign, setResolvedAlign] = useState<"center" | "start" | "end">(
    align,
  );
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  function clearHoverTimer() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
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
      clearHoverTimer();
    };
  }, []);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        clearHoverTimer();
        setPinned(false);
        setOpen(false);
      }
    }

    function handleMouseDown(event: MouseEvent) {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        clearHoverTimer();
        setPinned(false);
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [open]);

  function handleMouseEnter() {
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      showTooltip();
      hoverTimerRef.current = null;
    }, HOVER_OPEN_DELAY_MS);
  }

  function handleMouseLeave() {
    clearHoverTimer();
    if (!pinned) {
      setOpen(false);
    }
  }

  const verticalClass =
    resolvedSide === "bottom" ? "top-full mt-2" : "bottom-full mb-2";
  const horizontalClass =
    resolvedAlign === "start"
      ? "left-0"
      : resolvedAlign === "end"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <span
      ref={wrapperRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={() => {
        clearHoverTimer();
        showTooltip();
      }}
      onBlur={(e) => {
        if (!wrapperRef.current?.contains(e.relatedTarget as Node | null)) {
          clearHoverTimer();
          setPinned(false);
          setOpen(false);
        }
      }}
      className={`relative inline-flex items-center align-middle ${className}`}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          clearHoverTimer();
          if (open && pinned) {
            setPinned(false);
            setOpen(false);
          } else {
            setPinned(true);
            showTooltip();
          }
        }}
        className="inline-flex h-4.5 w-4.5 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-subtle hover:text-fg focus-visible:bg-accent-soft focus-visible:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <HelpCircleIcon className="h-3.5 w-3.5" />
      </button>

      {open && (
        <span
          id={tipId}
          role="tooltip"
          className={`pointer-events-auto absolute z-40 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border-strong bg-surface p-3 text-left text-xs font-normal leading-relaxed text-fg-secondary gw-shadow-elevated ${verticalClass} ${horizontalClass}`}
        >
          {title && (
            <span className="mb-1 block text-xs font-semibold text-fg">
              {title}
            </span>
          )}
          <span className="block">{text}</span>
        </span>
      )}
    </span>
  );
}
