"use client";

import { useMemo } from "react";
import { encodeQrMatrix, qrMatrixToSvgPath } from "@/lib/qr/encoder";

interface QrCodeSvgProps {
  value: string;
  label: string;
  className?: string;
}

export function QrCodeSvg({
  value,
  label,
  className = "h-56 w-56 rounded-xl border border-border bg-white p-2 shadow-xs",
}: QrCodeSvgProps) {
  const encoded = useMemo(() => {
    try {
      const matrix = encodeQrMatrix(value);
      return { ok: true as const, svg: qrMatrixToSvgPath(matrix) };
    } catch {
      return { ok: false as const };
    }
  }, [value]);

  if (!encoded.ok) {
    return (
      <div className="flex h-56 w-56 items-center justify-center rounded-xl border border-border bg-surface-subtle p-4 text-center text-xs text-muted">
        Link is too long to encode into a compact QR matrix. Use the copy button below instead.
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${encoded.svg.viewBoxSize} ${encoded.svg.viewBoxSize}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect
        width={encoded.svg.viewBoxSize}
        height={encoded.svg.viewBoxSize}
        fill="#FFFFFF"
      />
      <path d={encoded.svg.pathData} fill="#0A2540" />
    </svg>
  );
}
