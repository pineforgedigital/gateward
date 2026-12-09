"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { AlertBanner, Badge, Button, Modal } from "@/components/ui";
import {
  clientPointToNormalized,
  loadOrientedImageSource,
  normalizeDragRect,
  renderRedactedImageFile,
  type NormalizedPoint,
  type NormalizedRedactionBox,
} from "@/lib/privacy/redact-image";

interface ImageRedactionModalProps {
  file: File | null;
  zIndexClassName?: string;
  onClose: () => void;
  onApply: (redactedFile: File, redactedBoxCount: number) => void;
}

export function ImageRedactionModal({
  file,
  zIndexClassName,
  onClose,
  onApply,
}: ImageRedactionModalProps) {
  if (!file) {
    return null;
  }

  return (
    <ImageRedactionModalInner
      key={`${file.name}-${file.size}-${file.lastModified}`}
      file={file}
      zIndexClassName={zIndexClassName}
      onClose={onClose}
      onApply={onApply}
    />
  );
}

interface ImageRedactionModalInnerProps {
  file: File;
  zIndexClassName?: string;
  onClose: () => void;
  onApply: (redactedFile: File, redactedBoxCount: number) => void;
}

function ImageRedactionModalInner({
  file,
  zIndexClassName,
  onClose,
  onApply,
}: ImageRedactionModalInnerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedSourceRef = useRef<Awaited<
    ReturnType<typeof loadOrientedImageSource>
  > | null>(null);

  const [boxes, setBoxes] = useState<NormalizedRedactionBox[]>([]);
  const [dragStart, setDragStart] = useState<NormalizedPoint | null>(null);
  const [dragCurrent, setDragCurrent] = useState<NormalizedPoint | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    let cancelled = false;

    (async () => {
      try {
        const src = await loadOrientedImageSource(file);
        if (cancelled) {
          src.dispose();
          return;
        }
        loadedSourceRef.current?.dispose();
        loadedSourceRef.current = src;
        setIsLoaded(true);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : "Unable to load image.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      loadedSourceRef.current?.dispose();
      loadedSourceRef.current = null;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [file]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const src = loadedSourceRef.current;
    if (!canvas || !src || !isLoaded) return;

    const maxPreviewWidth = 960;
    const scale =
      src.width > maxPreviewWidth ? maxPreviewWidth / src.width : 1;
    const drawW = Math.max(1, Math.round(src.width * scale));
    const drawH = Math.max(1, Math.round(src.height * scale));
    canvas.width = drawW;
    canvas.height = drawH;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, drawW, drawH);
    src.drawToCanvas(ctx, drawW, drawH);

    // Draw committed opaque redaction boxes
    ctx.fillStyle = "#0A2540";
    for (const box of boxes) {
      ctx.fillRect(
        Math.round(box.x * drawW),
        Math.round(box.y * drawH),
        Math.max(1, Math.round(box.width * drawW)),
        Math.max(1, Math.round(box.height * drawH)),
      );
    }

    // Draw active drag selection preview directly on canvas (zero inline styles)
    if (dragStart && dragCurrent) {
      const previewBox = normalizeDragRect(dragStart, dragCurrent, 0.001);
      if (previewBox) {
        ctx.fillStyle = "rgba(79, 70, 229, 0.35)";
        ctx.strokeStyle = "#4F46E5";
        ctx.lineWidth = 2;
        const rx = Math.round(previewBox.x * drawW);
        const ry = Math.round(previewBox.y * drawH);
        const rw = Math.max(1, Math.round(previewBox.width * drawW));
        const rh = Math.max(1, Math.round(previewBox.height * drawH));
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
      }
    }
  }, [isLoaded, boxes, dragStart, dragCurrent]);

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (!isLoaded || isApplying) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(event.pointerId);
    const point = clientPointToNormalized(
      event.clientX,
      event.clientY,
      canvas.getBoundingClientRect(),
    );
    setDragStart(point);
    setDragCurrent(point);
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!dragStart || !isLoaded || isApplying) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    setDragCurrent(
      clientPointToNormalized(
        event.clientX,
        event.clientY,
        canvas.getBoundingClientRect(),
      ),
    );
  }

  function handlePointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!dragStart) return;
    const canvas = canvasRef.current;
    const endPoint = canvas
      ? clientPointToNormalized(
          event.clientX,
          event.clientY,
          canvas.getBoundingClientRect(),
        )
      : (dragCurrent ?? dragStart);
    const nextBox = normalizeDragRect(dragStart, endPoint);
    if (nextBox) {
      setBoxes((prev) => [...prev, nextBox]);
    }
    setDragStart(null);
    setDragCurrent(null);
  }

  async function handleConfirm(boxesToBake: readonly NormalizedRedactionBox[]) {
    if (!file || isApplying) return;
    setIsApplying(true);
    setErrorMsg(null);
    try {
      const cleanedFile = await renderRedactedImageFile(file, boxesToBake);
      onApply(cleanedFile, boxesToBake.length);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to apply image redaction.",
      );
    } finally {
      setIsApplying(false);
    }
  }

  return (
    <Modal
      isOpen={file !== null}
      onClose={() => !isApplying && onClose()}
      preventClose={isApplying}
      size="xl"
      zIndexClassName={zIndexClassName}
      eyebrow="Private image redaction"
      title={file ? `Redact & remove photo metadata · ${file.name}` : "Redact image"}
      description="Drag boxes over sensitive details like SSNs, signatures, or account numbers. Saving creates a clean copy right in your browser with hidden camera/location details removed."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge size="sm" variant={boxes.length > 0 ? "accent" : "neutral"}>
              {boxes.length} redaction box{boxes.length === 1 ? "" : "es"}
            </Badge>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isApplying || boxes.length === 0}
              onClick={() => setBoxes((prev) => prev.slice(0, -1))}
            >
              Undo box
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isApplying || boxes.length === 0}
              onClick={() => setBoxes([])}
            >
              Clear all
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={isApplying}
              onClick={() => void handleConfirm([])}
            >
              Remove photo metadata only
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={isApplying}
              disabled={!isLoaded || isApplying}
              onClick={() => void handleConfirm(boxes)}
            >
              {boxes.length > 0
                ? `Apply redaction (${boxes.length})`
                : "Save without photo metadata"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

        <div className="flex min-h-48 items-center justify-center rounded-xl border border-border bg-surface-subtle p-3">
          {!isLoaded && !errorMsg ? (
            <p className="text-xs text-muted">Preparing image...</p>
          ) : null}
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              setDragStart(null);
              setDragCurrent(null);
            }}
            className="max-h-[60vh] max-w-full cursor-crosshair touch-none rounded-lg border border-border bg-white shadow-xs"
          />
        </div>
      </div>
    </Modal>
  );
}
