"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { AlertBanner, Button, Modal } from "@/components/ui";
import { formatBytes } from "@/lib/transfers/format";
import { flattenPagesToRedactedPdf } from "@/lib/privacy/pdf-writer";
import { isRedactableImageFile } from "@/lib/privacy/redact-image";
import { ImageRedactionModal } from "@/components/shared/ImageRedactionModal";

interface StagedPage {
  id: string;
  file: File;
  previewUrl: string | null;
}

interface DocumentCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  maxBytes: number;
  maxPages?: number;
  title?: string;
  description?: string;
  onConfirmFiles: (files: File[]) => void;
}

export function DocumentCaptureModal({
  isOpen,
  onClose,
  maxBytes,
  maxPages = 20,
  title = "Scan or photograph document pages",
  description = "Snap photos of each page with your camera or select existing scans. Pages stay privately on your device until encrypted.",
  onConfirmFiles,
}: DocumentCaptureModalProps) {
  const [pages, setPages] = useState<StagedPage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [redactingPageId, setRedactingPageId] = useState<string | null>(null);
  const [redactedIds, setRedactedIds] = useState<ReadonlyArray<string>>([]);
  const [isCombiningPdf, setIsCombiningPdf] = useState(false);
  const pagesRef = useRef<StagedPage[]>([]);

  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  useEffect(() => {
    return () => {
      for (const page of pagesRef.current) {
        if (page.previewUrl) {
          URL.revokeObjectURL(page.previewUrl);
        }
      }
    };
  }, []);

  function clearAndClose() {
    for (const page of pagesRef.current) {
      if (page.previewUrl) {
        URL.revokeObjectURL(page.previewUrl);
      }
    }
    setPages([]);
    setRedactingPageId(null);
    setRedactedIds([]);
    setErrorMsg(null);
    onClose();
  }

  function handleFileCapture(event: ChangeEvent<HTMLInputElement>) {
    const incoming = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (incoming.length === 0) return;

    const currentBytes = pages.reduce((sum, p) => sum + p.file.size, 0);
    const addedBytes = incoming.reduce((sum, f) => sum + f.size, 0);
    if (currentBytes + addedBytes > maxBytes) {
      setErrorMsg(
        `Combined pages exceed the ${formatBytes(maxBytes)} upload limit.`,
      );
      return;
    }

    if (pages.length + incoming.length > maxPages) {
      setErrorMsg(`You can stage up to ${maxPages} pages per upload.`);
      return;
    }

    setErrorMsg(null);
    const staged: StagedPage[] = incoming.map((file) => {
      const isImage = file.type.startsWith("image/");
      return {
        id: crypto.randomUUID(),
        file,
        previewUrl: isImage ? URL.createObjectURL(file) : null,
      };
    });
    setPages((prev) => [...prev, ...staged]);
  }

  function movePage(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      if (item) {
        next.splice(target, 0, item);
      }
      return next;
    });
  }

  function removePage(index: number) {
    setPages((prev) => {
      const removed = prev[index];
      if (removed?.previewUrl) {
        URL.revokeObjectURL(removed.previewUrl);
      }
      return prev.filter((_, i) => i !== index);
    });
  }

  function handleConfirm() {
    if (pages.length === 0 || isCombiningPdf) return;
    const files = pages.map((p) => p.file);
    clearAndClose();
    onConfirmFiles(files);
  }

  async function handleCombineAsPdf() {
    if (pages.length === 0 || isCombiningPdf) return;
    setIsCombiningPdf(true);
    setErrorMsg(null);
    try {
      const pdfFile = await flattenPagesToRedactedPdf(
        pages.map((p) => ({ file: p.file, boxes: [] })),
        "scanned-document.pdf",
      );
      clearAndClose();
      onConfirmFiles([pdfFile]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Failed to combine captured pages into PDF.",
      );
    } finally {
      setIsCombiningPdf(false);
    }
  }

  const allPagesAreRedactableImages =
    pages.length >= 1 && pages.every((p) => isRedactableImageFile(p.file));

  const totalBytes = pages.reduce((sum, p) => sum + p.file.size, 0);
  const activeRedactionPage =
    redactingPageId !== null
      ? (pages.find((p) => p.id === redactingPageId) ?? null)
      : null;

  function applyPageRedaction(pageId: string, redactedFile: File, boxCount: number) {
    setPages((prev) =>
      prev.map((page) => {
        if (page.id !== pageId) return page;
        if (page.previewUrl) {
          URL.revokeObjectURL(page.previewUrl);
        }
        return {
          ...page,
          file: redactedFile,
          previewUrl: URL.createObjectURL(redactedFile),
        };
      }),
    );
    if (boxCount >= 0) {
      setRedactedIds((prev) => (prev.includes(pageId) ? prev : [...prev, pageId]));
    }
    setRedactingPageId(null);
  }

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={() => !isCombiningPdf && clearAndClose()}
        preventClose={isCombiningPdf}
        eyebrow="Mobile document capture"
        title={title}
        description={description}
        size="lg"
        footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">
            {pages.length} page{pages.length === 1 ? "" : "s"} staged ·{" "}
            {formatBytes(totalBytes)}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={isCombiningPdf}
              onClick={clearAndClose}
            >
              Cancel
            </Button>
            {allPagesAreRedactableImages && (
              <Button
                type="button"
                variant="outline"
                loading={isCombiningPdf}
                loadingLabel="Combining PDF..."
                disabled={pages.length === 0 || isCombiningPdf}
                onClick={() => void handleCombineAsPdf()}
              >
                Combine as single PDF
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              disabled={pages.length === 0 || isCombiningPdf}
              onClick={handleConfirm}
            >
              Attach {pages.length || ""} page{pages.length === 1 ? "" : "s"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border-strong bg-surface-subtle p-4">
          <label
            htmlFor="mobile-document-capture-input"
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-fg shadow-xs transition-colors hover:bg-accent-hover"
          >
            <span>{pages.length === 0 ? "Open camera / capture page" : "Add another page"}</span>
            <input
              id="mobile-document-capture-input"
              type="file"
              accept="image/*,application/pdf"
              capture="environment"
              multiple
              onChange={handleFileCapture}
              className="sr-only"
            />
          </label>
          <p className="text-xs text-muted">
            Accepts camera photos or PDFs up to {formatBytes(maxBytes)}.
          </p>
        </div>

        {pages.length > 0 && (
          <div className="grid max-h-80 gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
            {pages.map((page, index) => (
              <div
                key={page.id}
                className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3"
              >
                {page.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={page.previewUrl}
                    alt={`Captured page ${index + 1}`}
                    className="h-16 w-16 shrink-0 rounded-lg border border-border object-cover"
                  />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-subtle text-xs font-medium text-fg-secondary">
                    PDF
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-xs font-medium text-fg">
                      Page {index + 1} · {page.file.name}
                    </p>
                    {redactedIds.includes(page.id) && (
                      <span className="shrink-0 rounded-full border border-success/30 bg-success-soft px-1.5 py-0.5 text-[10px] font-medium text-success-fg">
                        Redacted
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted">
                    {formatBytes(page.file.size)}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isRedactableImageFile(page.file) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setRedactingPageId(page.id)}
                      >
                        Redact
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={index === 0}
                      onClick={() => movePage(index, -1)}
                    >
                      Up
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={index === pages.length - 1}
                      onClick={() => movePage(index, 1)}
                    >
                      Down
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => removePage(index)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      </Modal>
      <ImageRedactionModal
        zIndexClassName="z-[55]"
        file={activeRedactionPage?.file ?? null}
        onClose={() => setRedactingPageId(null)}
        onApply={(redactedFile, boxCount) => {
          if (activeRedactionPage) {
            applyPageRedaction(activeRedactionPage.id, redactedFile, boxCount);
          } else {
            setRedactingPageId(null);
          }
        }}
      />
    </>
  );
}
