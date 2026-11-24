"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardCountdownPill } from "@/components/shared/ClipboardCountdownPill";
import { useClipboardAutoClear } from "@/components/shared/useClipboardAutoClear";
import { type BundleFileEntry, extractFileSlices } from "@/lib/crypto";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";

interface FilePreviewModalProps {
  file: BundleFileEntry | null;
  decryptedChunks: readonly Uint8Array<ArrayBuffer>[] | null;
  onClose: () => void;
  onDownload: (entry: BundleFileEntry) => void;
}

export function FilePreviewModal({
  file,
  decryptedChunks,
  onClose,
  onDownload,
}: FilePreviewModalProps) {
  const [wrapLines, setWrapLines] = useState(true);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const clipboard = useClipboardAutoClear(30);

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

    if (
      classification.kind === "image" ||
      classification.kind === "pdf"
    ) {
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
    if (!previewData?.blob) {
      queueMicrotask(() => setBlobUrl(null));
      return;
    }

    const createdUrl = URL.createObjectURL(previewData.blob);
    queueMicrotask(() => setBlobUrl(createdUrl));

    const handlePageHide = () => {
      URL.revokeObjectURL(createdUrl);
    };
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      URL.revokeObjectURL(createdUrl);
    };
  }, [previewData]);

  useEffect(() => {
    if (!file) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [file, onClose]);

  if (!file || !decryptedChunks || !previewData) {
    return null;
  }

  const { classification } = previewData;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ram-preview-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[10px] text-accent uppercase">
                Zero-Disk RAM Preview
              </span>
              <span className="font-mono text-[11px] text-muted">
                {formatBytes(file.size)} · {classification.canonicalMimeType}
              </span>
            </div>
            <h2
              id="ram-preview-title"
              className="mt-1 truncate font-mono text-sm font-semibold text-zinc-100"
            >
              {file.name}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-accent/60 hover:text-accent"
            >
              Download File
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-border bg-canvas px-2.5 py-1.5 font-mono text-xs text-muted hover:text-zinc-100"
            >
              Esc
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-6">
          {classification.kind === "text" && previewData.lines && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setWrapLines((prev) => !prev)}
                    className="rounded border border-border bg-elevated px-2.5 py-1 font-mono text-[11px] text-zinc-200 hover:border-zinc-500"
                  >
                    {wrapLines ? "Wrap: On" : "Wrap: Off"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (previewData.text !== null) {
                        void clipboard.copyWithAutoClear(previewData.text);
                      }
                    }}
                    className="rounded bg-accent px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
                  >
                    Copy Text
                  </button>
                </div>
                <ClipboardCountdownPill
                  status={clipboard.status}
                  secondsLeft={clipboard.secondsLeft}
                  onClearNow={() => void clipboard.clearNow()}
                />
              </div>

              {clipboard.errorMessage && (
                <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                  {clipboard.errorMessage}
                </p>
              )}

              <div className="overflow-auto rounded-md border border-border bg-canvas p-3 font-mono text-xs">
                <ol className="space-y-0.5">
                  {previewData.lines.map((line, idx) => (
                    <li key={idx} className="flex gap-4">
                      <span className="w-10 shrink-0 select-none text-right text-zinc-600">
                        {idx + 1}
                      </span>
                      <code
                        className={`text-zinc-100 ${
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
            </div>
          )}

          {classification.kind === "image" && blobUrl && (
            <div className="flex flex-col items-center justify-center rounded-md border border-border bg-canvas p-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- Renders memory-backed Blob URL directly from RAM without remote URL */}
              <img
                src={blobUrl}
                alt={file.name}
                className="max-h-[68vh] max-w-full rounded object-contain"
              />
            </div>
          )}

          {classification.kind === "pdf" && blobUrl && (
            <div className="space-y-3">
              <p className="font-mono text-[11px] text-muted">
                Verified %PDF- signature rendered inside isolated CSP
                frame-src blob: sandbox.
              </p>
              <iframe
                src={blobUrl}
                title={file.name}
                className="h-[68vh] w-full rounded-md border border-border bg-canvas"
              />
            </div>
          )}

          {classification.kind === "unsupported" && (
            <div className="rounded-md border border-border bg-canvas p-8 text-center">
              <p className="font-mono text-sm text-zinc-200">
                Preview Unavailable in Browser RAM
              </p>
              <p className="mt-2 text-xs text-muted">{classification.reason}</p>
              <button
                type="button"
                onClick={() => onDownload(file)}
                className="mt-4 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Download {file.name}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
