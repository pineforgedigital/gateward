"use client";

import { AlertBanner, Badge, Button } from "@/components/ui";
import type {
  ChecklistSlotStatus,
  DropboxChecklistSlotPublic,
} from "@/lib/dropboxes/validation";

const PUBLIC_SLOT_BADGE: Record<
  ChecklistSlotStatus,
  { variant: "neutral" | "info" | "success" | "warning"; label: string }
> = {
  pending: { variant: "neutral", label: "Needed" },
  submitted: { variant: "info", label: "Uploaded" },
  approved: { variant: "success", label: "Approved" },
  replacement_requested: { variant: "warning", label: "Replacement requested" },
};

interface PublicDropboxChecklistSectionProps {
  slots: readonly DropboxChecklistSlotPublic[];
  selectedSlot: DropboxChecklistSlotPublic | null;
  selectedSlotId: string | null;
  submittedOrApprovedCount: number;
  approvedSlotCount: number;
  acceptsNewSubmissions: boolean;
  isUploading: boolean;
  onSelectSlot: (slotId: string) => void;
  onTakePhotoForSlot: (slotId: string) => void;
  onOpenQrForSlot: (slotKey: string, slotLabel: string) => void;
}

export function PublicDropboxChecklistSection({
  slots,
  selectedSlot,
  selectedSlotId,
  submittedOrApprovedCount,
  approvedSlotCount,
  acceptsNewSubmissions,
  isUploading,
  onSelectSlot,
  onTakePhotoForSlot,
  onOpenQrForSlot,
}: PublicDropboxChecklistSectionProps) {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-fg">
            Requested documents checklist
          </h2>
          <p className="text-xs text-muted">
            {submittedOrApprovedCount} of {slots.length} uploaded ·{" "}
            {approvedSlotCount} of {slots.length} approved
          </p>
        </div>
        {selectedSlot && (
          <Badge variant="accent" size="sm">
            Selected: {selectedSlot.label}
          </Badge>
        )}
      </div>

      <div className="space-y-2">
        {slots.map((slot) => {
          const badge = PUBLIC_SLOT_BADGE[slot.status];
          const isSelected = selectedSlotId === slot.id;
          const canSelect =
            slot.status !== "approved" &&
            (acceptsNewSubmissions || slot.status === "replacement_requested");

          return (
            <div
              key={slot.id}
              className={`rounded-xl border p-3.5 transition-colors ${
                isSelected
                  ? "border-accent bg-surface shadow-xs"
                  : "border-border bg-surface/80"
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg">
                      {slot.label}
                    </span>
                    <Badge size="sm" variant={badge.variant} dot>
                      {badge.label}
                    </Badge>
                    <Badge size="sm" variant="neutral">
                      {slot.required ? "Required" : "Optional"}
                    </Badge>
                    {slot.acceptedExtensions &&
                      slot.acceptedExtensions.length > 0 && (
                        <Badge size="sm" variant="info">
                          Accepted:{" "}
                          {slot.acceptedExtensions.map((e) => `.${e}`).join(", ")}
                          {slot.strictExtensions ? " (required)" : ""}
                        </Badge>
                      )}
                  </div>
                  {slot.description && (
                    <p className="text-xs text-fg-secondary">
                      {slot.description}
                    </p>
                  )}
                  {slot.instructions && (
                    <p className="text-xs leading-relaxed text-fg-secondary">
                      {slot.instructions}
                    </p>
                  )}
                  {slot.status === "replacement_requested" &&
                    slot.reviewNote && (
                      <AlertBanner variant="warning" className="mt-2">
                        Staff note: {slot.reviewNote}
                      </AlertBanner>
                    )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={isSelected ? "primary" : "secondary"}
                    size="sm"
                    disabled={!canSelect || isUploading}
                    onClick={() => onSelectSlot(slot.id)}
                  >
                    {slot.status === "approved"
                      ? "Approved"
                      : isSelected
                        ? "Selected for upload"
                        : slot.status === "replacement_requested"
                          ? "Upload replacement"
                          : "Select slot"}
                  </Button>
                  {canSelect && (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isUploading}
                        onClick={() => onTakePhotoForSlot(slot.id)}
                      >
                        Take photo
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isUploading}
                        onClick={() => onOpenQrForSlot(slot.slotKey, slot.label)}
                      >
                        Phone QR
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
