"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardCountdownPill } from "@/components/shared/ClipboardCountdownPill";
import { FenceViewCanvas } from "@/components/shared/FenceViewCanvas";
import { WatermarkSvgOverlay } from "@/components/shared/WatermarkSvgOverlay";
import { useClipboardAutoClear } from "@/components/shared/useClipboardAutoClear";
import { AlertBanner, Badge, Button, CloseIcon } from "@/components/ui";
import { acquireBodyScrollLock } from "@/components/ui/scroll-lock";
import { type BundleFileEntry, extractFileSlices } from "@/lib/crypto";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { bakeImagePreviewWatermark } from "@/lib/privacy/watermark";
import { formatBytes } from "@/lib/transfers/format";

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
  const clipboard = useClipboardAutoClear(30);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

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
      const text = new TextDecoder("utf-8", { fatal: true }).decode(combined);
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
      queueMicrotask(() => setBlobUrl(null));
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
      setBlobUrl(url);
    })().catch(() => {
      if (!cancelled) {
        const fallbackUrl = URL.createObjectURL(sourceBlob);
        activeCreatedUrl = fallbackUrl;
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

  useEffect(() => {
    if (!isOpen) return undefined;

    const previousFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const releaseScrollLock = acquireBodyScrollLock();

    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      releaseScrollLock();
      if (previousFocused && previousFocused.isConnected) {
        previousFocused.focus();
      }
    };
  }, [isOpen]);

  if (!file || !decryptedChunks || !previewData) {
    return null;
  }

  const { classification } = previewData;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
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
                Zero-Disk RAM Preview
              </Badge>
              {fenceView && (
                <Badge variant="info" size="sm">
                  Fence View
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

        <div className="flex-1 overflow-auto p-6">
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
              <p className="font-mono text-[11px] text-muted">
                Verified %PDF- signature rendered inside isolated CSP
                frame-src blob: sandbox.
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
              <p className="font-mono text-sm text-fg">
                Preview Unavailable in Browser RAM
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
}
