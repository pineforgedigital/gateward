"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
} from "react";
import { AlertBanner, Badge, Button, Input, Modal } from "@/components/ui";
import {
  flattenPagesToRedactedPdf,
  MAX_PDF_ASSEMBLY_PAGES,
} from "@/lib/privacy/pdf-writer";
import {
  clientPointToNormalized,
  isRedactableImageFile,
  loadOrientedImageSource,
  normalizeDragRect,
  type NormalizedPoint,
  type NormalizedRedactionBox,
} from "@/lib/privacy/redact-image";
import { formatBytes } from "@/lib/transfers/format";

interface StagedPdfPage {
  readonly id: string;
  readonly file: File;
  readonly fromInitial: boolean;
  readonly boxes: readonly NormalizedRedactionBox[];
  readonly rotationDeg: 0 | 90 | 180 | 270;
}

interface MultiPageRedactionModalProps {
  isOpen: boolean;
  initialFiles: readonly File[];
  maxPages?: number;
  defaultFilename?: string;
  onClose: () => void;
  onExportPdf: (
    pdfFile: File,
    sourceFilesReplaced: readonly File[],
    totalBoxes: number,
  ) => void;
}

export function MultiPageRedactionModal({
  isOpen,
  initialFiles,
  maxPages = MAX_PDF_ASSEMBLY_PAGES,
  defaultFilename = "redacted-document.pdf",
  onClose,
  onExportPdf,
}: MultiPageRedactionModalProps) {
  if (!isOpen || initialFiles.length === 0) {
    return null;
  }

  const signature = initialFiles
    .map((f) => `${f.name}-${f.size}-${f.lastModified}`)
    .join("|");

  return (
    <MultiPageRedactionModalInner
      key={signature}
      initialFiles={initialFiles}
      maxPages={maxPages}
      defaultFilename={defaultFilename}
      onClose={onClose}
      onExportPdf={onExportPdf}
    />
  );
}

interface MultiPageRedactionModalInnerProps {
  initialFiles: readonly File[];
  maxPages: number;
  defaultFilename: string;
  onClose: () => void;
  onExportPdf: (
    pdfFile: File,
    sourceFilesReplaced: readonly File[],
    totalBoxes: number,
  ) => void;
}

function MultiPageRedactionModalInner({
  initialFiles,
  maxPages,
  defaultFilename,
  onClose,
  onExportPdf,
}: MultiPageRedactionModalInnerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedSourceRef = useRef<Awaited<
    ReturnType<typeof loadOrientedImageSource>
  > | null>(null);
  const addInputRef = useRef<HTMLInputElement | null>(null);

  const [pages, setPages] = useState<StagedPdfPage[]>(() =>
    initialFiles.slice(0, maxPages).map((file) => ({
      id: crypto.randomUUID(),
      file,
      fromInitial: true,
      boxes: [],
      rotationDeg: 0,
    })),
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [outputFilename, setOutputFilename] = useState(defaultFilename);
  const [dragStart, setDragStart] = useState<NormalizedPoint | null>(null);
  const [dragCurrent, setDragCurrent] = useState<NormalizedPoint | null>(null);
  const [loadedPageId, setLoadedPageId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePage = pages[activeIndex] ?? null;
  const activePageId = activePage?.id ?? null;
  const activePageFile = activePage?.file ?? null;
  const isActiveLoaded = Boolean(activePageId && loadedPageId === activePageId);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!activePageId || !activePageFile) {
      loadedSourceRef.current?.dispose();
      loadedSourceRef.current = null;
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const src = await loadOrientedImageSource(activePageFile);
        if (cancelled) {
          src.dispose();
          return;
        }
        loadedSourceRef.current?.dispose();
        loadedSourceRef.current = src;
        setLoadedPageId(activePageId);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : "Unable to decode image page.",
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
  }, [activePageId, activePageFile]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const src = loadedSourceRef.current;
    if (!canvas || !src || !activePage || !isActiveLoaded) return;

    const rotation = activePage.rotationDeg;
    const swapAxes = rotation === 90 || rotation === 270;
    const rotatedW = swapAxes ? src.height : src.width;
    const rotatedH = swapAxes ? src.width : src.height;

    const maxPreviewWidth = 900;
    const scale = rotatedW > maxPreviewWidth ? maxPreviewWidth / rotatedW : 1;
    const drawW = Math.max(1, Math.round(rotatedW * scale));
    const drawH = Math.max(1, Math.round(rotatedH * scale));
    const naturalDrawW = Math.max(1, Math.round(src.width * scale));
    const naturalDrawH = Math.max(1, Math.round(src.height * scale));

    canvas.width = drawW;
    canvas.height = drawH;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, drawW, drawH);

    ctx.save();
    ctx.translate(drawW / 2, drawH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-naturalDrawW / 2, -naturalDrawH / 2);
    src.drawToCanvas(ctx, naturalDrawW, naturalDrawH);
    ctx.restore();

    ctx.fillStyle = "#0A2540";
    for (const box of activePage.boxes) {
      ctx.fillRect(
        Math.round(box.x * drawW),
        Math.round(box.y * drawH),
        Math.max(1, Math.round(box.width * drawW)),
        Math.max(1, Math.round(box.height * drawH)),
      );
    }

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
  }, [activePage, isActiveLoaded, dragStart, dragCurrent]);

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (!isActiveLoaded || isExporting || !activePage) return;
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
    if (!dragStart || !isActiveLoaded || isExporting) return;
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
    if (!dragStart || !activePage) return;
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
      const targetId = activePage.id;
      setPages((prev) =>
        prev.map((p) =>
          p.id === targetId ? { ...p, boxes: [...p.boxes, nextBox] } : p,
        ),
      );
    }
    setDragStart(null);
    setDragCurrent(null);
  }

  function handleAddMorePages(event: ChangeEvent<HTMLInputElement>) {
    const incoming = Array.from(event.target.files ?? []).filter(
      isRedactableImageFile,
    );
    event.target.value = "";
    if (incoming.length === 0) return;
    if (pages.length + incoming.length > maxPages) {
      setErrorMsg(
        `You can combine up to ${maxPages} pages into a single redacted PDF.`,
      );
      return;
    }
    setErrorMsg(null);
    const nextPages: StagedPdfPage[] = incoming.map((file) => ({
      id: crypto.randomUUID(),
      file,
      fromInitial: false,
      boxes: [],
      rotationDeg: 0,
    }));
    setPages((prev) => [...prev, ...nextPages]);
  }

  function movePage(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      if (item) next.splice(target, 0, item);
      return next;
    });
    if (activeIndex === index) {
      setActiveIndex(target);
    } else if (activeIndex === target) {
      setActiveIndex(index);
    }
  }

  function rotateActivePage() {
    if (!activePage || isExporting) return;
    const nextRot = ((activePage.rotationDeg + 90) % 360) as
      | 0
      | 90
      | 180
      | 270;
    const targetId = activePage.id;
    setPages((prev) =>
      prev.map((p) =>
        p.id === targetId ? { ...p, rotationDeg: nextRot, boxes: [] } : p,
      ),
    );
  }

  function removePageAt(index: number) {
    if (pages.length <= 1 || isExporting) return;
    setPages((prev) => prev.filter((_, i) => i !== index));
    setActiveIndex((prevIdx) => {
      if (prevIdx >= pages.length - 1) return Math.max(0, pages.length - 2);
      if (prevIdx > index) return prevIdx - 1;
      return prevIdx;
    });
  }

  function undoBoxOnActive() {
    if (!activePage || activePage.boxes.length === 0 || isExporting) return;
    const targetId = activePage.id;
    setPages((prev) =>
      prev.map((p) =>
        p.id === targetId ? { ...p, boxes: p.boxes.slice(0, -1) } : p,
      ),
    );
  }

  function clearBoxesOnActive() {
    if (!activePage || activePage.boxes.length === 0 || isExporting) return;
    const targetId = activePage.id;
    setPages((prev) =>
      prev.map((p) => (p.id === targetId ? { ...p, boxes: [] } : p)),
    );
  }

  const totalBoxes = pages.reduce((sum, p) => sum + p.boxes.length, 0);

  async function handleExportPdf() {
    if (pages.length === 0 || isExporting) return;
    setIsExporting(true);
    setErrorMsg(null);
    try {
      const pdfFile = await flattenPagesToRedactedPdf(
        pages.map((p) => ({
          file: p.file,
          boxes: p.boxes,
          rotationDeg: p.rotationDeg,
        })),
        outputFilename,
      );
      const replacedInitial = pages
        .filter((p) => p.fromInitial)
        .map((p) => p.file);
      onExportPdf(pdfFile, replacedInitial, totalBoxes);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Failed to package pages into a redacted PDF.",
      );
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <Modal
      isOpen={true}
      onClose={() => !isExporting && onClose()}
      preventClose={isExporting}
      size="xl"
      eyebrow="Multi-page PDF packager"
      title="Redact & combine pages into a clean PDF"
      description="Drag boxes over sensitive areas on each page. Exporting flattens every page locally in browser RAM, destroys covered pixels, strips EXIF/GPS tags, and builds a single metadata-free PDF before encryption."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge size="sm" variant={totalBoxes > 0 ? "accent" : "neutral"}>
              {pages.length} page{pages.length === 1 ? "" : "s"} · {totalBoxes}{" "}
              redaction{totalBoxes === 1 ? "" : "s"}
            </Badge>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isExporting || !activePage || activePage.boxes.length === 0}
              onClick={undoBoxOnActive}
            >
              Undo box
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isExporting || !activePage || activePage.boxes.length === 0}
              onClick={clearBoxesOnActive}
            >
              Clear page
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isExporting || !activePage}
              onClick={rotateActivePage}
            >
              Rotate 90°
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={isExporting}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={isExporting}
              loadingLabel="Building PDF..."
              disabled={!isActiveLoaded || isExporting}
              onClick={() => void handleExportPdf()}
            >
              Flatten &amp; create PDF
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

        <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
          <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fg">
                Pages ({pages.length}/{maxPages})
              </span>
              <input
                ref={addInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                onChange={handleAddMorePages}
                className="sr-only"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isExporting || pages.length >= maxPages}
                onClick={() => addInputRef.current?.click()}
              >
                + Add pages
              </Button>
            </div>

            <ol className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {pages.map((page, index) => {
                const isSelected = index === activeIndex;
                return (
                  <li
                    key={page.id}
                    className={`rounded-lg border p-2 text-xs transition-colors ${
                      isSelected
                        ? "border-accent bg-accent/10"
                        : "border-border bg-surface hover:border-border-strong"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => {
                        setDragStart(null);
                        setDragCurrent(null);
                        setActiveIndex(index);
                      }}
                      className="w-full cursor-pointer text-left"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold text-fg">
                          Page {index + 1}
                        </span>
                        {page.boxes.length > 0 && (
                          <Badge size="sm" variant="accent">
                            {page.boxes.length} box
                            {page.boxes.length === 1 ? "" : "es"}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                        {page.file.name}
                      </p>
                      <p className="font-mono text-[10px] text-muted">
                        {formatBytes(page.file.size)}
                        {page.rotationDeg > 0 ? ` · ${page.rotationDeg}°` : ""}
                      </p>
                    </button>

                    <div className="mt-2 flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isExporting || index === 0}
                        onClick={() => movePage(index, -1)}
                      >
                        Up
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isExporting || index === pages.length - 1}
                        onClick={() => movePage(index, 1)}
                      >
                        Down
                      </Button>
                      {pages.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isExporting}
                          onClick={() => removePageAt(index)}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            <Input
              id="multi-page-pdf-filename"
              label="Output PDF filename"
              monospace
              disabled={isExporting}
              value={outputFilename}
              onChange={(e) => setOutputFilename(e.target.value)}
              placeholder="redacted-document.pdf"
            />
          </div>

          <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-border bg-surface-subtle p-3">
            {!isActiveLoaded && !errorMsg ? (
              <p className="text-xs text-muted">
                Decoding page {activeIndex + 1} locally in RAM...
              </p>
            ) : null}
            <canvas
              ref={canvasRef}
              data-testid="multipage-redaction-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => {
                setDragStart(null);
                setDragCurrent(null);
              }}
              className="min-h-32 min-w-32 max-h-[58vh] max-w-full cursor-crosshair touch-none rounded-lg border border-border bg-white shadow-xs"
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}
