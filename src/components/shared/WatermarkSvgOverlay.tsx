"use client";

import { useId } from "react";

interface WatermarkSvgOverlayProps {
  label: string;
}

/**
 * Pure-SVG diagonal repeating watermark overlay for RAM previews and revealed secrets.
 * Strictly pointer-events-none and select-none so scrolling, copying, and interaction
 * pass directly through without interference, and uses zero inline styles for CSP.
 */
export function WatermarkSvgOverlay({ label }: WatermarkSvgOverlayProps) {
  const rawId = useId();
  const patternId = `gw-wm-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 z-10 overflow-hidden"
    >
      <svg className="h-full w-full" aria-hidden="true">
        <defs>
          <pattern
            id={patternId}
            width="280"
            height="140"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-24)"
          >
            <text
              x="16"
              y="72"
              fill="#0A2540"
              fillOpacity="0.12"
              fontSize="12"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
              fontWeight="600"
            >
              {label}
            </text>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
    </div>
  );
}
