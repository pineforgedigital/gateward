"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { Badge, Button } from "@/components/ui";
import type { CanonicalImageMime } from "@/lib/preview/policy";
import {
  clampBandCenterRatio,
  computeFenceBandBounds,
  computeFenceTextTotalHeight,
  drawFenceCurtainOverlay,
  drawFencePrivacyShield,
  drawFenceTextCanvas,
  isFenceViewObscured,
  stepFenceBandRatio,
  type FenceBandPreset,
} from "@/lib/privacy/fence-view";
import { loadOrientedImageSource } from "@/lib/privacy/redact-image";
import { bakeImagePreviewWatermark } from "@/lib/privacy/watermark";

interface FenceViewCanvasProps {
  mode: "image" | "text" | "pdf";
  imageBlob?: Blob | null;
  imageMimeType?: CanonicalImageMime;
  pdfBlobUrl?: string | null;
  pdfTitle?: string;
  lines?: readonly string[];
  watermarkLabel?: string | null;
}

const PRESET_OPTIONS: ReadonlyArray<{ id: FenceBandPreset; label: string }> = [
  { id: "narrow", label: "Narrow" },
  { id: "standard", label: "Standard" },
  { id: "wide", label: "Wide" },
];

const TEXT_CANVAS_WIDTH = 820;
const TEXT_CANVAS_HEIGHT = 420;

export function FenceViewCanvas({
  mode,
  imageBlob = null,
  imageMimeType = "image/png",
  pdfBlobUrl = null,
  pdfTitle = "Protected PDF",
  lines = [],
  watermarkLabel = null,
}: FenceViewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedSourceRef = useRef<Awaited<
    ReturnType<typeof loadOrientedImageSource>
  > | null>(null);

  const [bandPreset, setBandPreset] = useState<FenceBandPreset>("standard");
  const [bandCenterRatio, setBandCenterRatio] = useState(0.35);
  const [scrollOffsetPx, setScrollOffsetPx] = useState(0);
  const [pdfInteractMode, setPdfInteractMode] = useState<"curtain" | "scroll">(
    "curtain",
  );
  const [imageReadyKey, setImageReadyKey] = useState(0);

  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document !== "undefined" ? document.hasFocus() : true,
  );
  const [documentHidden, setDocumentHidden] = useState(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );

  const obscured = isFenceViewObscured(windowFocused, documentHidden);

  const totalTextHeight = useMemo(
    () =>
      mode === "text"
        ? computeFenceTextTotalHeight(
            lines,
            TEXT_CANVAS_WIDTH,
            TEXT_CANVAS_HEIGHT,
          )
        : TEXT_CANVAS_HEIGHT,
    [mode, lines],
  );
  const maxTextScroll = Math.max(0, totalTextHeight - TEXT_CANVAS_HEIGHT);

  useEffect(() => {
    const handleBlur = () => setWindowFocused(false);
    const handleFocus = () => setWindowFocused(true);
    const handleVisibility = () => setDocumentHidden(document.hidden);

    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (mode !== "image" || !imageBlob) {
      loadedSourceRef.current?.dispose();
      loadedSourceRef.current = null;
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const effectiveBlob = watermarkLabel
          ? await bakeImagePreviewWatermark(
              imageBlob,
              imageMimeType,
              watermarkLabel,
            )
          : imageBlob;
        if (cancelled) return;
        const file = new File([effectiveBlob], "fence-preview", {
          type: imageMimeType,
        });
        const src = await loadOrientedImageSource(file);
        if (cancelled) {
          src.dispose();
          return;
        }
        loadedSourceRef.current?.dispose();
        loadedSourceRef.current = src;
        setImageReadyKey((k) => k + 1);
      } catch {
        // Ignore transient decode failures
      }
    })();

    return () => {
      cancelled = true;
      loadedSourceRef.current?.dispose();
      loadedSourceRef.current = null;
    };
  }, [mode, imageBlob, imageMimeType, watermarkLabel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (mode === "image") {
      const src = loadedSourceRef.current;
      const drawW = src ? Math.min(960, Math.max(1, src.width)) : 720;
      const drawH = src
        ? Math.max(1, Math.round((src.height / Math.max(1, src.width)) * drawW))
        : 420;
      canvas.width = drawW;
      canvas.height = drawH;

      if (obscured) {
        drawFencePrivacyShield(ctx, drawW, drawH);
        return;
      }

      if (!src) {
        ctx.fillStyle = "#F7F9FC";
        ctx.fillRect(0, 0, drawW, drawH);
        return;
      }

      src.drawToCanvas(ctx, drawW, drawH);
      const bounds = computeFenceBandBounds(drawH, bandCenterRatio, bandPreset);
      drawFenceCurtainOverlay(ctx, drawW, drawH, bounds, "over-content");
      return;
    }

    if (mode === "text") {
      canvas.width = TEXT_CANVAS_WIDTH;
      canvas.height = TEXT_CANVAS_HEIGHT;
      const bounds = computeFenceBandBounds(
        TEXT_CANVAS_HEIGHT,
        bandCenterRatio,
        bandPreset,
      );
      drawFenceTextCanvas(ctx, lines, {
        width: TEXT_CANVAS_WIDTH,
        height: TEXT_CANVAS_HEIGHT,
        scrollOffsetPx,
        watermarkLabel,
        bounds,
        obscured,
      });
      return;
    }

    // pdf mode
    const drawW = 860;
    const drawH = 540;
    canvas.width = drawW;
    canvas.height = drawH;
    if (obscured) {
      drawFencePrivacyShield(ctx, drawW, drawH);
      return;
    }
    const bounds = computeFenceBandBounds(drawH, bandCenterRatio, bandPreset);
    drawFenceCurtainOverlay(ctx, drawW, drawH, bounds, "cutout-overlay");
  }, [
    mode,
    obscured,
    bandCenterRatio,
    bandPreset,
    scrollOffsetPx,
    lines,
    watermarkLabel,
    imageReadyKey,
  ]);

  function updateBandFromPointer(clientY: number, rect: DOMRect) {
    const safeH = rect.height > 0 ? rect.height : 1;
    setBandCenterRatio(clampBandCenterRatio((clientY - rect.top) / safeH));
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    updateBandFromPointer(
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
  }

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    updateBandFromPointer(
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    const nextRatio = stepFenceBandRatio(bandCenterRatio, event.key);
    if (nextRatio !== null) {
      event.preventDefault();
      setBandCenterRatio(nextRatio);
    }
  }

  function handleWheel(event: WheelEvent<HTMLElement>) {
    if (mode !== "text" || obscured || maxTextScroll <= 0) return;
    event.preventDefault();
    setScrollOffsetPx((prev) =>
      Math.max(0, Math.min(maxTextScroll, prev + event.deltaY)),
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="accent" size="sm">
            Privacy Curtain active
          </Badge>
          <span className="text-muted">
            Move pointer or press Up/Down arrows · masks on window switch
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {mode === "pdf" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setPdfInteractMode((m) =>
                  m === "curtain" ? "scroll" : "curtain",
                )
              }
            >
              {pdfInteractMode === "curtain" ? "Scroll PDF" : "Move curtain"}
            </Button>
          )}
          {mode === "text" && maxTextScroll > 0 && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={scrollOffsetPx <= 0}
                onClick={() =>
                  setScrollOffsetPx((prev) => Math.max(0, prev - 140))
                }
              >
                Scroll up
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={scrollOffsetPx >= maxTextScroll}
                onClick={() =>
                  setScrollOffsetPx((prev) =>
                    Math.min(maxTextScroll, prev + 140),
                  )
                }
              >
                Scroll down
              </Button>
            </>
          )}
          {PRESET_OPTIONS.map((opt) => (
            <Button
              key={opt.id}
              type="button"
              size="sm"
              variant={bandPreset === opt.id ? "primary" : "outline"}
              onClick={() => setBandPreset(opt.id)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      {mode === "pdf" ? (
        <div
          data-testid="fence-view-container"
          data-fence-obscured={obscured ? "true" : "false"}
          data-fence-band-y={bandCenterRatio.toFixed(2)}
          tabIndex={0}
          aria-label="Privacy Curtain PDF preview. Move pointer or press Up and Down arrows to shift the reading band."
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onKeyDown={handleKeyDown}
          className="relative h-[68vh] w-full overflow-hidden rounded-md border border-border bg-surface-subtle focus:ring-2 focus:ring-accent/40 focus:outline-none"
        >
          {!obscured && pdfBlobUrl ? (
            <iframe
              src={pdfBlobUrl}
              title={pdfTitle}
              className="relative z-0 h-full w-full bg-surface-subtle"
            />
          ) : null}
          <canvas
            ref={canvasRef}
            data-testid="fence-view-canvas"
            className={`absolute inset-0 z-10 h-full w-full touch-none select-none ${
              obscured || pdfInteractMode === "curtain"
                ? "pointer-events-auto"
                : "pointer-events-none"
            }`}
          />
        </div>
      ) : (
        <div
          data-testid="fence-view-container"
          data-fence-obscured={obscured ? "true" : "false"}
          data-fence-band-y={bandCenterRatio.toFixed(2)}
          tabIndex={0}
          aria-label="Privacy Curtain protected canvas. Move pointer or press Up and Down arrows to shift the reading band."
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onKeyDown={handleKeyDown}
          onWheel={handleWheel}
          className="flex justify-center overflow-hidden rounded-md border border-border bg-surface-subtle focus:ring-2 focus:ring-accent/40 focus:outline-none"
        >
          <canvas
            ref={canvasRef}
            data-testid="fence-view-canvas"
            className="max-h-[68vh] max-w-full touch-none select-none"
          />
        </div>
      )}
    </div>
  );
}
