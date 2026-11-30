"use client";

import { useRef, useState } from "react";
import { Button, DownloadIcon } from "@/components/ui";
import { calculateChunkCount, MAX_BUNDLE_FILES } from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";
import {
  isRedactableImageFile,
  stripImageExif,
} from "@/lib/privacy/redact-image";
import { ImageRedactionModal } from "@/components/shared/ImageRedactionModal";
import { MultiPageRedactionModal } from "@/components/shared/MultiPageRedactionModal";

interface MultiFileDropzoneProps {
  files: File[];
  maxTotalBytes: number;
  maxFiles?: number;
  disabled?: boolean;
  inputId: string;
  accept?: string;
  onChange: (nextFiles: File[]) => void;
  onValidationError?: (message: string | null) => void;
  caption?: string;
}

export function MultiFileDropzone({
  files,
  maxTotalBytes,
  maxFiles = MAX_BUNDLE_FILES,
  disabled = false,
  inputId,
  accept,
  onChange,
  onValidationError,
  caption = "Select or drop 1 file, or bundle up to 50 files into a streaming AES-256-GCM transfer.",
}: MultiFileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [redactingIndex, setRedactingIndex] = useState<number | null>(null);
  const [showPdfPackager, setShowPdfPackager] = useState(false);
  const [strippingIndex, setStrippingIndex] = useState<number | null>(null);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [privacyBadges, setPrivacyBadges] = useState<
    ReadonlyArray<{ file: File; label: string }>
  >([]);

  const badgeForFile = (file: File): string | null =>
    privacyBadges.find((entry) => entry.file === file)?.label ?? null;

  const replaceFileWithBadge = (
    idx: number,
    updatedFile: File,
    badgeLabel: string,
  ) => {
    const target = files[idx];
    if (!target) return;
    const nextFiles = files.map((f, i) => (i === idx ? updatedFile : f));
    setPrivacyBadges((prev) => [
      ...prev.filter(
        (entry) => nextFiles.includes(entry.file) && entry.file !== updatedFile,
      ),
      { file: updatedFile, label: badgeLabel },
    ]);
    setPrivacyError(null);
    onValidationError?.(null);
    onChange(nextFiles);
  };

  const handleStripExif = async (idx: number) => {
    const target = files[idx];
    if (!target || disabled || strippingIndex !== null) return;
    setPrivacyError(null);
    setStrippingIndex(idx);
    try {
      const cleaned = await stripImageExif(target);
      replaceFileWithBadge(idx, cleaned, "EXIF stripped");
    } catch (err) {
      setPrivacyError(
        err instanceof Error ? err.message : "Could not strip EXIF metadata.",
      );
    } finally {
      setStrippingIndex(null);
    }
  };

  const activeRedactionFile =
    redactingIndex !== null ? (files[redactingIndex] ?? null) : null;
  const redactableImages = files.filter(isRedactableImageFile);

  const handlePackagedPdf = (
    pdfFile: File,
    sourceFilesReplaced: readonly File[],
    totalBoxes: number,
  ) => {
    const replacedSet = new Set(sourceFilesReplaced);
    const firstReplacedIdx = files.findIndex((f) => replacedSet.has(f));
    const remaining = files.filter((f) => !replacedSet.has(f));
    const insertAt = firstReplacedIdx >= 0 ? firstReplacedIdx : remaining.length;
    const nextFiles = [
      ...remaining.slice(0, insertAt),
      pdfFile,
      ...remaining.slice(insertAt),
    ];
    const badgeLabel =
      totalBoxes > 0
        ? "Redacted PDF · metadata stripped"
        : "Flattened PDF · metadata stripped";
    setPrivacyBadges((prev) => [
      ...prev.filter((entry) => nextFiles.includes(entry.file)),
      { file: pdfFile, label: badgeLabel },
    ]);
    setPrivacyError(null);
    onValidationError?.(null);
    setShowPdfPackager(false);
    onChange(nextFiles);
  };

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const plannedChunks =
    files.length > 0 ? calculateChunkCount(totalBytes) : 0;

  function appendCandidateFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;

    const incoming = Array.from(fileList);
    const merged = [...files, ...incoming];
    if (merged.length > maxFiles) {
      onValidationError?.(
        `A maximum of ${maxFiles} files can be bundled in a single transfer.`,
      );
      return;
    }

    const nextTotal = merged.reduce((sum, f) => sum + f.size, 0);
    if (nextTotal > maxTotalBytes) {
      onValidationError?.(
        `Total bundle size (${formatBytes(nextTotal)}) exceeds the ${formatBytes(maxTotalBytes)} limit.`,
      );
      return;
    }

    onValidationError?.(null);
    onChange(merged);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  function handleRemoveAt(index: number) {
    onValidationError?.(null);
    const next = files.filter((_, idx) => idx !== index);
    onChange(next);
  }

  function handleClearAll() {
    onValidationError?.(null);
    onChange([]);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-3">
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple
        accept={accept}
        disabled={disabled}
        onChange={(e) => appendCandidateFiles(e.target.files)}
        className="sr-only"
      />

      <div
        role="button"
        tabIndex={0}
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !disabled) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!disabled) {
            appendCandidateFiles(e.dataTransfer.files);
          }
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-6 py-8 text-center transition-colors ${
          isDragging
            ? "border-accent bg-accent/10"
            : "border-border-strong bg-surface-subtle hover:border-accent/60"
        }`}
      >
        <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-md border border-border bg-elevated text-accent">
          <DownloadIcon className="h-4 w-4 rotate-180" />
        </div>
        <p className="text-sm font-medium text-fg">
          Drag &amp; drop files here, or click to browse
        </p>
        <p className="mt-1 font-mono text-xs text-muted">{caption}</p>
        {files.length > 0 && (
          <p className="mt-2 font-mono text-xs font-medium text-accent">
            {files.length} {files.length === 1 ? "file" : "files"} staged ·{" "}
            {formatBytes(totalBytes)} · {plannedChunks}{" "}
            {plannedChunks === 1 ? "chunk" : "chunks"}
          </p>
        )}
      </div>

      {files.length > 0 && (
        <div className="rounded-md border border-border bg-surface-subtle">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2">
            <span className="text-xs font-medium text-muted">
              Selected files ({files.length}/{maxFiles} ·{" "}
              {formatBytes(totalBytes)})
            </span>
            <div className="flex items-center gap-3">
              {redactableImages.length >= 1 && (
                <button
                  type="button"
                  disabled={disabled || strippingIndex !== null}
                  onClick={() => {
                    setPrivacyError(null);
                    setShowPdfPackager(true);
                  }}
                  className="cursor-pointer text-xs font-medium text-accent hover:underline disabled:opacity-40"
                >
                  Package as redacted PDF
                </button>
              )}
              <button
                type="button"
                disabled={disabled}
                onClick={handleClearAll}
                className="cursor-pointer font-mono text-[11px] text-muted hover:text-fg disabled:opacity-40"
              >
                Clear All
              </button>
            </div>
          </div>
          <ul className="max-h-48 divide-y divide-border overflow-y-auto">
            {files.map((file, idx) => {
              const redactable = isRedactableImageFile(file);
              const badge = badgeForFile(file);
              const isStripping = strippingIndex === idx;
              return (
                <li
                  key={`${file.name}-${file.size}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-mono text-fg">{file.name}</p>
                      {badge && (
                        <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                          {badge}
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-[11px] text-muted">
                      {formatBytes(file.size)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {redactable && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={disabled || isStripping}
                          onClick={() => {
                            setPrivacyError(null);
                            setRedactingIndex(idx);
                          }}
                        >
                          Redact
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={disabled || strippingIndex !== null}
                          onClick={() => {
                            void handleStripExif(idx);
                          }}
                        >
                          {isStripping ? "Stripping..." : "Strip EXIF"}
                        </Button>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={disabled || isStripping}
                      onClick={() => handleRemoveAt(idx)}
                      className="hover:border-danger/40 hover:text-danger-fg"
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {privacyError && (
            <p
              role="alert"
              className="border-t border-border bg-rose-50 px-3.5 py-2 text-xs text-rose-700"
            >
              {privacyError}
            </p>
          )}
          <ImageRedactionModal
            file={activeRedactionFile}
            onClose={() => setRedactingIndex(null)}
            onApply={(redactedFile, boxCount) => {
              if (redactingIndex !== null) {
                replaceFileWithBadge(
                  redactingIndex,
                  redactedFile,
                  boxCount > 0 ? "Redacted · EXIF stripped" : "EXIF stripped",
                );
              }
              setRedactingIndex(null);
            }}
          />
          <MultiPageRedactionModal
            isOpen={showPdfPackager}
            initialFiles={redactableImages}
            onClose={() => setShowPdfPackager(false)}
            onExportPdf={handlePackagedPdf}
          />
        </div>
      )}
    </div>
  );
}
