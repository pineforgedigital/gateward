"use client";

import { Button, Input, Modal } from "@/components/ui";

interface ReplacementModalTarget {
  dropboxId: string;
  slotId: string;
  slotLabel: string;
}

interface ChecklistReplacementModalProps {
  target: ReplacementModalTarget | null;
  reviewBusySlotId: string | null;
  noteInput: string;
  onNoteInputChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function ChecklistReplacementModal({
  target,
  reviewBusySlotId,
  noteInput,
  onNoteInputChange,
  onClose,
  onConfirm,
}: ChecklistReplacementModalProps) {
  return (
    <Modal
      isOpen={target !== null}
      onClose={onClose}
      preventClose={Boolean(reviewBusySlotId)}
      eyebrow="Checklist review"
      title={
        target
          ? `Request replacement for "${target.slotLabel}"`
          : "Request replacement"
      }
      description="This lets your client upload a clearer or updated document into this slot without using extra upload capacity."
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(reviewBusySlotId)}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={Boolean(reviewBusySlotId)}
            onClick={onConfirm}
          >
            Request replacement
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Input
          id="replacement-review-note"
          label="Optional short guidance note (240 chars max)"
          maxLength={240}
          value={noteInput}
          onChange={(e) => onNoteInputChange(e.target.value)}
          placeholder="e.g., Page 2 signature was cut off; please re-scan."
        />
        <p className="text-xs leading-relaxed text-muted">
          This short note is shown on the public upload page so your client
          knows what to fix. Keep it generic and avoid sensitive details.
        </p>
      </div>
    </Modal>
  );
}
