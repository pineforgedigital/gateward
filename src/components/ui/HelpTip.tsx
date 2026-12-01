"use client";

import { useEffect, useId, useRef, useState } from "react";
import { HelpCircleIcon } from "@/components/ui/icons";

export interface HelpTipProps {
  text: string;
  label?: string;
  side?: "top" | "bottom";
  align?: "center" | "start" | "end";
  className?: string;
}

const HOVER_OPEN_DELAY_MS = 250;

export function HelpTip({
  text,
  label = "More information",
  side = "top",
  align = "center",
  className = "",
}: HelpTipProps) {
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  function clearHoverTimer() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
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
      setOpen(true);
      hoverTimerRef.current = null;
    }, HOVER_OPEN_DELAY_MS);
  }

  function handleMouseLeave() {
    clearHoverTimer();
    if (!pinned) {
      setOpen(false);
    }
  }

  const verticalClass = side === "bottom" ? "top-full mt-2" : "bottom-full mb-2";
  const horizontalClass =
    align === "start"
      ? "left-0"
      : align === "end"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <span
      ref={wrapperRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={() => {
        clearHoverTimer();
        setOpen(true);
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
            setOpen(true);
          }
        }}
        className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:text-fg focus-visible:text-accent"
      >
        <HelpCircleIcon className="h-3.5 w-3.5" />
      </button>

      {open && (
        <span
          id={tipId}
          role="tooltip"
          className={`pointer-events-auto absolute z-40 w-64 max-w-[calc(100vw-2rem)] rounded-lg bg-fg px-3 py-2 text-left text-xs font-normal leading-relaxed text-surface gw-shadow-elevated ${verticalClass} ${horizontalClass}`}
        >
          {text}
        </span>
      )}
    </span>
  );
}
