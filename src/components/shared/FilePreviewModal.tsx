"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardCountdownPill } from "@/components/shared/ClipboardCountdownPill";
import { FenceViewCanvas } from "@/components/shared/FenceViewCanvas";
import { WatermarkSvgOverlay } from "@/components/shared/WatermarkSvgOverlay";
import { useClipboardAutoClear } from "@/components/shared/useClipboardAutoClear";
import { AlertBanner, Badge, Button, CloseIcon } from "@/components/ui";
import { type BundleFileEntry, extractFileSlices } from "@/lib/crypto";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { bakeImagePreviewWatermark } from "@/lib/privacy/watermark";
import { formatBytes } from "@/lib/transfers/format";
import { useDialogFocusTrap } from "@/lib/ui/focus-trap";

interface FilePreviewModalProps {
  file: BundleFileEntry | null;
  decryptedChunks: readonly Uint8Array<ArrayBuffer>[] | null;
  watermarkLabel?: string | null;
  fenceView?: boolean;
  onClose: () => void;
  onDownload: (entry: BundleFileEntry) => void;
}

export function FilePreviewModal({
  file,
  decryptedChunks,
  watermarkLabel = null,
  fenceView = false,
  onClose,
  onDownload,
}: FilePreviewModalProps) {
  const [wrapLines, setWrapLines] = useState(true);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [watermarkFailed, setWatermarkFailed] = useState(false);
  const clipboard = useClipboardAutoClear(30);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const previewData = useMemo(() => {
    if (!file || !decryptedChunks) return null;

    const slices = extractFileSlices(
      decryptedChunks,
      file.byteOffset,
      file.byteLength,
    );
    const classification = classifyPreviewableFile(
      file.name,
      file.mimeType,
      file.size,
      slices,
    );

    if (classification.kind === "text") {
      const combined = new Uint8Array(file.byteLength);
      let offset = 0;
      for (const s of slices) {
        combined.set(s, offset);
        offset += s.byteLength;
      }
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(combined);
      } catch {
        return {
          classification: {
            kind: "unsupported" as const,
            canonicalMimeType: "application/octet-stream",
            reason: "File contains invalid UTF-8 bytes and cannot be previewed as text.",
          },
          text: null as string | null,
          lines: null as string[] | null,
          blob: null as Blob | null,
        };
      } finally {
        combined.fill(0);
      }
      const lines = text.split(/\r?\n/);
      return {
        classification,
        text,
        lines,
        blob: null as Blob | null,
      };
    }

    if (classification.kind === "image" || classification.kind === "pdf") {
      // Strictly construct preview Blob using canonical MIME returned by policy, never sender MIME.
      const blob = new Blob(slices, {
        type: classification.canonicalMimeType,
      });
      return {
        classification,
        text: null as string | null,
        lines: null as string[] | null,
        blob,
      };
    }

    return {
      classification,
      text: null as string | null,
      lines: null as string[] | null,
      blob: null as Blob | null,
    };
  }, [file, decryptedChunks]);

  useEffect(() => {
    const sourceBlob = previewData?.blob;
    if (!sourceBlob || !previewData) {
      queueMicrotask(() => {
        setBlobUrl(null);
        setWatermarkFailed(false);
      });
      return;
    }

    let cancelled = false;
    let activeCreatedUrl: string | null = null;

    const handlePageHide = () => {
      if (activeCreatedUrl) {
        URL.revokeObjectURL(activeCreatedUrl);
        activeCreatedUrl = null;
      }
    };
    window.addEventListener("pagehide", handlePageHide);

    (async () => {
      let targetBlob = sourceBlob;
      if (watermarkLabel && previewData.classification.kind === "image") {
        targetBlob = await bakeImagePreviewWatermark(
          sourceBlob,
          previewData.classification.canonicalMimeType,
          watermarkLabel,
        );
      }
      if (cancelled) return;
      const url = URL.createObjectURL(targetBlob);
      activeCreatedUrl = url;
      setWatermarkFailed(false);
      setBlobUrl(url);
    })().catch(() => {
      if (cancelled) return;
      if (watermarkLabel && previewData.classification.kind === "image") {
        // Fail closed when watermarking is required so unwatermarked plaintext images never render.
        setBlobUrl(null);
        setWatermarkFailed(true);
      } else {
        const fallbackUrl = URL.createObjectURL(sourceBlob);
        activeCreatedUrl = fallbackUrl;
        setWatermarkFailed(false);
        setBlobUrl(fallbackUrl);
      }
    });

    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", handlePageHide);
      if (activeCreatedUrl) {
        URL.revokeObjectURL(activeCreatedUrl);
        activeCreatedUrl = null;
      }
    };
  }, [previewData, watermarkLabel]);

  const isOpen = Boolean(file && decryptedChunks && previewData);

  useDialogFocusTrap({
    isOpen,
    containerRef: panelRef,
    closeOnEscape: true,
    onClose,
  });

  if (!file || !decryptedChunks || !previewData) {
    return null;
  }

  const { classification } = previewData;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ram-preview-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-border bg-surface text-fg shadow-2xl focus:outline-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent" size="sm">
                Private browser preview
              </Badge>
              {fenceView && (
                <Badge variant="info" size="sm">
                  Privacy Curtain
                </Badge>
              )}
              <span className="font-mono text-[11px] text-muted">
                {formatBytes(file.size)} · {classification.canonicalMimeType}
              </span>
            </div>
            <h2
              id="ram-preview-title"
              className="mt-1.5 truncate font-mono text-sm font-semibold text-fg"
            >
              {file.name}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onDownload(file)}
            >
              Download File
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-elevated text-muted transition-colors hover:border-border-strong hover:text-fg"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-6">
          {classification.kind === "text" && previewData.lines && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setWrapLines((prev) => !prev)}
                  >
                    {wrapLines ? "Wrap: On" : "Wrap: Off"}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      if (previewData.text !== null) {
                        void clipboard.copyWithAutoClear(previewData.text);
                      }
                    }}
                  >
                    Copy Text
                  </Button>
                </div>
                <ClipboardCountdownPill
                  status={clipboard.status}
                  secondsLeft={clipboard.secondsLeft}
                  onClearNow={() => void clipboard.clearNow()}
                />
              </div>

              {clipboard.errorMessage && (
                <AlertBanner variant="danger">{clipboard.errorMessage}</AlertBanner>
              )}

              {fenceView ? (
                <FenceViewCanvas
                  mode="text"
                  lines={previewData.lines}
                  watermarkLabel={watermarkLabel}
                />
              ) : (
                <div className="relative overflow-hidden rounded-md border border-border bg-surface-subtle">
                  <div className="relative z-0 max-h-[65vh] overflow-auto p-3 font-mono text-xs">
                    <ol className="space-y-0.5">
                      {previewData.lines.map((line, idx) => (
                        <li key={idx} className="flex gap-4">
                          <span className="w-10 shrink-0 select-none text-right text-muted">
                            {idx + 1}
                          </span>
                          <code
                            className={`text-fg ${
                              wrapLines
                                ? "break-all whitespace-pre-wrap"
                                : "whitespace-pre"
                            }`}
                          >
                            {line.length > 0 ? line : " "}
                          </code>
                        </li>
                      ))}
                    </ol>
                  </div>
                  {watermarkLabel && <WatermarkSvgOverlay label={watermarkLabel} />}
                </div>
              )}
            </div>
          )}

          {classification.kind === "image" && previewData.blob && (
            fenceView ? (
              <FenceViewCanvas
                mode="image"
                imageBlob={previewData.blob}
                imageMimeType={classification.canonicalMimeType}
                watermarkLabel={watermarkLabel}
              />
            ) : watermarkFailed ? (
              <div className="rounded-md border border-border bg-surface-subtle p-6 text-center text-sm text-fg-secondary">
                Watermarked preview could not be rendered in this browser.
                Download the file to view it safely.
              </div>
            ) : blobUrl ? (
              <div className="flex flex-col items-center justify-center rounded-md border border-border bg-surface-subtle p-4">
                {/* eslint-disable-next-line @next/next/no-img-element -- Renders memory-backed Blob URL directly from RAM without remote URL */}
                <img
                  src={blobUrl}
                  alt={file.name}
                  className="max-h-[68vh] max-w-full rounded object-contain"
                />
              </div>
            ) : null
          )}

          {classification.kind === "pdf" && blobUrl && (
            <div className="space-y-3">
              <p className="text-xs text-muted">
                Verified PDF rendered inside an isolated browser preview.
              </p>
              {fenceView ? (
                <FenceViewCanvas
                  mode="pdf"
                  pdfBlobUrl={blobUrl}
                  pdfTitle={file.name}
                />
              ) : (
                <div className="relative overflow-hidden rounded-md border border-border bg-surface-subtle">
                  <iframe
                    src={blobUrl}
                    title={file.name}
                    className="relative z-0 h-[68vh] w-full bg-surface-subtle"
                  />
                  {watermarkLabel && <WatermarkSvgOverlay label={watermarkLabel} />}
                </div>
              )}
            </div>
          )}

          {classification.kind === "unsupported" && (
            <div className="rounded-md border border-border bg-surface-subtle p-8 text-center">
              <p className="text-sm font-semibold text-fg">
                Preview unavailable in this browser
              </p>
              <p className="mt-2 text-xs text-muted">{classification.reason}</p>
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => onDownload(file)}
                className="mt-4"
              >
                Download {file.name}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
}
