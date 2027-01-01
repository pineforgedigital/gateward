"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { AlertBanner, Badge, Button, Checkbox } from "@/components/ui";
import {
  formatAcceptAttribute,
  type SlotExtensionCheckResult,
} from "@/lib/dropboxes/format-hints";
import type {
  ChecklistSlotStatus,
  DropboxChecklistSlotPublic,
} from "@/lib/dropboxes/validation";
import { formatRecipientMessage } from "@/lib/i18n/recipient";
import { formatBytes } from "@/lib/transfers/format";

interface PublicDropboxChecklistSectionProps {
  slots: readonly DropboxChecklistSlotPublic[];
  filesBySlotId: Record<string, File[]>;
  slotExtensionChecks: Record<string, SlotExtensionCheckResult<File>>;
  formatOverrideBySlotId: Record<string, boolean>;
  submittedOrApprovedCount: number;
  approvedSlotCount: number;
  acceptsNewSubmissions: boolean;
  isUploading: boolean;
  onAddFiles: (slotId: string, incoming: File[]) => void;
  onRemoveFile: (slotId: string, fileIndex: number) => void;
  onClearSlotFiles: (slotId: string) => void;
  onSetFormatOverride: (slotId: string, allow: boolean) => void;
  onOpenCaptureForSlot: (slotId: string) => void;
}

export function PublicDropboxChecklistSection({
  slots,
  filesBySlotId,
  slotExtensionChecks,
  formatOverrideBySlotId,
  submittedOrApprovedCount,
  approvedSlotCount,
  acceptsNewSubmissions,
  isUploading,
  onAddFiles,
  onRemoveFile,
  onClearSlotFiles,
  onSetFormatOverride,
  onOpenCaptureForSlot,
}: PublicDropboxChecklistSectionProps) {
  const { t } = useRecipientLocale();
  const d = t.dropbox;
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);

  const badgeMeta: Record<
    ChecklistSlotStatus,
    { variant: "neutral" | "info" | "success" | "warning"; label: string }
  > = {
    pending: { variant: "neutral", label: d.slotStatusNeeded },
    submitted: { variant: "info", label: d.slotStatusUploaded },
    approved: { variant: "success", label: d.slotStatusApproved },
    replacement_requested: {
      variant: "warning",
      label: d.slotStatusReplacement,
    },
  };

  const stagedCount = slots.filter(
    (s) => (filesBySlotId[s.id]?.length ?? 0) > 0,
  ).length;
  const progressCount = slots.filter(
    (s) =>
      s.status === "submitted" ||
      s.status === "approved" ||
      (filesBySlotId[s.id]?.length ?? 0) > 0,
  ).length;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-canvas p-4">
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-fg">
              {d.checklistHeading}
            </h2>
            <p className="text-xs tabular-nums text-muted">
              {formatRecipientMessage(d.checklistCounts, {
                uploaded: submittedOrApprovedCount,
                approved: approvedSlotCount,
                total: slots.length,
              })}
              {stagedCount > 0
                ? ` · ${stagedCount} ready to send`
                : ""}
            </p>
          </div>
          <p className="text-xs text-muted">
            Attach files to each item below, then click Send once at the bottom.
          </p>
        </div>
        <progress
          aria-label={d.checklistHeading}
          className="gw-progress"
          value={progressCount}
          max={Math.max(1, slots.length)}
        />
      </div>

      <div className="space-y-3">
        {slots.map((slot, idx) => {
          const badge = badgeMeta[slot.status];
          const canUpload =
            slot.status !== "approved" &&
            (acceptsNewSubmissions || slot.status === "replacement_requested");
          const attachedFiles = filesBySlotId[slot.id] ?? [];
          const hasFiles = attachedFiles.length > 0;
          const extCheck = slotExtensionChecks[slot.id];
          const hasMismatch = hasFiles && extCheck && !extCheck.allMatch;
          const formattedExtList = (slot.acceptedExtensions ?? [])
            .map((e) => `.${e}`)
            .join(", ");
          const mismatchedNames = extCheck?.mismatched
            .map((f) => f.name)
            .join(", ") ?? "";
          const isDragOver = dragOverSlotId === slot.id;

          function handleInputChange(e: ChangeEvent<HTMLInputElement>) {
            const incoming = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (incoming.length > 0) {
              onAddFiles(slot.id, incoming);
            }
          }

          function handleDrop(e: DragEvent<HTMLDivElement>) {
            e.preventDefault();
            e.stopPropagation();
            setDragOverSlotId(null);
            if (!canUpload || isUploading) return;
            const dropped = Array.from(e.dataTransfer.files ?? []);
            if (dropped.length > 0) {
              onAddFiles(slot.id, dropped);
            }
          }

          return (
            <div
              key={slot.id}
              onDragOver={(e) => {
                if (!canUpload || isUploading) return;
                e.preventDefault();
                setDragOverSlotId(slot.id);
              }}
              onDragLeave={() => {
                if (dragOverSlotId === slot.id) {
                  setDragOverSlotId(null);
                }
              }}
              onDrop={handleDrop}
              className={`space-y-3 rounded-xl border p-4 transition-colors ${
                isDragOver
                  ? "border-accent bg-accent-soft/40 ring-2 ring-accent/25"
                  : hasFiles
                    ? "border-success/40 bg-surface"
                    : "border-border bg-surface hover:border-border-strong"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-canvas text-[11px] font-semibold tabular-nums text-muted border border-border">
                      {idx + 1}
                    </span>
                    <span className="text-sm font-semibold text-fg">
                      {slot.label}
                    </span>
                    {hasFiles ? (
                      <Badge size="sm" variant="success" dot>
                        Ready ({attachedFiles.length}{" "}
                        {attachedFiles.length === 1 ? "file" : "files"})
                      </Badge>
                    ) : (
                      <Badge size="sm" variant={badge.variant} dot>
                        {badge.label}
                      </Badge>
                    )}
                    <Badge size="sm" variant="neutral">
                      {slot.required ? d.slotRequired : d.slotOptional}
                    </Badge>
                    {slot.acceptedExtensions &&
                      slot.acceptedExtensions.length > 0 && (
                        <Badge size="sm" variant="neutral">
                          {formatRecipientMessage(d.slotAccepted, {
                            extensions: formattedExtList,
                          })}
                          {slot.strictExtensions ? d.slotAcceptedStrict : ""}
                        </Badge>
                      )}
                  </div>
                  {slot.description && (
                    <p className="text-xs leading-relaxed text-fg-secondary">
                      {slot.description}
                    </p>
                  )}
                  {slot.instructions && (
                    <p className="text-xs leading-relaxed text-muted">
                      {slot.instructions}
                    </p>
                  )}
                </div>

                {canUpload && (
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant={hasFiles ? "secondary" : "primary"}
                      size="sm"
                      disabled={isUploading}
                      onClick={() => inputRefs.current[slot.id]?.click()}
                    >
                      {hasFiles ? "Add more files" : "Choose files"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={isUploading}
                      onClick={() => onOpenCaptureForSlot(slot.id)}
                    >
                      Scan / Take photo
                    </Button>
                    <input
                      ref={(el) => {
                        inputRefs.current[slot.id] = el;
                      }}
                      id={`dropbox-slot-input-${slot.id}`}
                      data-slot-label={slot.label}
                      type="file"
                      multiple
                      accept={formatAcceptAttribute(
                        slot.acceptedExtensions ?? [],
                      )}
                      aria-label={`Choose files for ${slot.label}`}
                      className="hidden"
                      disabled={isUploading}
                      onChange={handleInputChange}
                    />
                  </div>
                )}
              </div>

              {slot.status === "replacement_requested" && slot.reviewNote && (
                <AlertBanner variant="warning">
                  {formatRecipientMessage(d.staffNotePrefix, {
                    note: slot.reviewNote,
                  })}
                </AlertBanner>
              )}

              {canUpload && !hasFiles && (
                <p className="rounded-lg border border-dashed border-border bg-canvas/70 px-3 py-2 text-center text-[11px] text-muted">
                  Drag &amp; drop files onto this box, or use the buttons above
                </p>
              )}

              {hasFiles && (
                <div className="space-y-2 rounded-lg border border-border bg-canvas p-2.5">
                  <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-muted">
                    <span className="tabular-nums">
                      {attachedFiles.length}{" "}
                      {attachedFiles.length === 1 ? "file" : "files"} attached (
                      {formatBytes(
                        attachedFiles.reduce((sum, f) => sum + f.size, 0),
                      )}
                      )
                    </span>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => onClearSlotFiles(slot.id)}
                      className="cursor-pointer font-medium text-muted transition-colors hover:text-fg disabled:opacity-50"
                    >
                      Clear
                    </button>
                  </div>
                  <ul className="divide-y divide-border rounded-md border border-border bg-surface">
                    {attachedFiles.map((file, fileIdx) => (
                      <li
                        key={`${slot.id}-${file.name}-${file.size}-${fileIdx}`}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono text-fg">
                            {file.name}
                          </p>
                          <p className="text-[11px] tabular-nums text-muted">
                            {formatBytes(file.size)}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isUploading}
                          onClick={() => onRemoveFile(slot.id, fileIdx)}
                        >
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {hasMismatch && (
                <AlertBanner
                  variant={slot.strictExtensions ? "danger" : "warning"}
                >
                  <div className="space-y-2">
                    <p>
                      {slot.strictExtensions
                        ? formatRecipientMessage(d.strictMismatchError, {
                            extensions: formattedExtList,
                            files: mismatchedNames,
                          })
                        : formatRecipientMessage(d.softMismatchWarning, {
                            extensions: formattedExtList,
                            label: slot.label,
                            files: mismatchedNames,
                          })}
                    </p>
                    {!slot.strictExtensions && (
                      <Checkbox
                        id={`dropbox-format-override-${slot.id}`}
                        data-testid="dropbox-format-override"
                        label={d.overrideFormatMismatch}
                        checked={Boolean(formatOverrideBySlotId[slot.id])}
                        onChange={(e) =>
                          onSetFormatOverride(slot.id, e.target.checked)
                        }
                      />
                    )}
                  </div>
                </AlertBanner>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
