"use client";

import { useRef, useState } from "react";
import { Button, DownloadIcon } from "@/components/ui";
import { calculateChunkCount, MAX_BUNDLE_FILES } from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";

interface MultiFileDropzoneProps {
  files: File[];
  maxTotalBytes: number;
  maxFiles?: number;
  disabled?: boolean;
  inputId: string;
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
  onChange,
  onValidationError,
  caption = "Select or drop 1 file, or bundle up to 50 files into a streaming AES-256-GCM transfer.",
}: MultiFileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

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
          <div className="flex items-center justify-between border-b border-border px-3.5 py-2">
            <span className="font-mono text-[11px] text-muted uppercase">
              Bundle Manifest ({files.length}/{maxFiles} files ·{" "}
              {formatBytes(totalBytes)})
            </span>
            <button
              type="button"
              disabled={disabled}
              onClick={handleClearAll}
              className="cursor-pointer font-mono text-[11px] text-muted hover:text-fg disabled:opacity-40"
            >
              Clear All
            </button>
          </div>
          <ul className="max-h-48 divide-y divide-border overflow-y-auto">
            {files.map((file, idx) => (
              <li
                key={`${file.name}-${file.size}-${idx}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-fg">{file.name}</p>
                  <p className="font-mono text-[11px] text-muted">
                    {formatBytes(file.size)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => handleRemoveAt(idx)}
                  className="hover:border-danger/40 hover:text-danger-fg"
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
