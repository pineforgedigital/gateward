"use client";

import type { ChecklistSlotDraft } from "@/components/dropbox/types";
import { MAX_CHECKLIST_SLOTS } from "@/lib/dropboxes/validation";
import { Button, Checkbox, Input, PlusIcon } from "@/components/ui";

interface ChecklistSlotsBuilderProps {
  slots: readonly ChecklistSlotDraft[];
  onAdd: () => void;
  onUpdate: (index: number, patch: Partial<ChecklistSlotDraft>) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (index: number) => void;
  title?: string;
  helperText?: string;
}

export function ChecklistSlotsBuilder({
  slots,
  onAdd,
  onUpdate,
  onMove,
  onRemove,
  title = "Document checklist slots (optional)",
  helperText = "Define named file slots so clients upload the exact documents requested and see live review status.",
}: ChecklistSlotsBuilderProps) {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-fg">
            {title} ({slots.length}/{MAX_CHECKLIST_SLOTS})
          </p>
          <p className="text-xs text-muted">{helperText}</p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={slots.length >= MAX_CHECKLIST_SLOTS}
          onClick={onAdd}
          leftIcon={<PlusIcon className="h-3.5 w-3.5" />}
        >
          Add document slot
        </Button>
      </div>

      {slots.length > 0 && (
        <div className="space-y-2.5">
          {slots.map((slot, idx) => (
            <div
              key={`checklist-slot-draft-${idx}`}
              className="grid gap-2.5 rounded-lg border border-border bg-surface p-3 sm:grid-cols-12 sm:items-center"
            >
              <div className="sm:col-span-4">
                <Input
                  type="text"
                  maxLength={80}
                  value={slot.label}
                  onChange={(e) => onUpdate(idx, { label: e.target.value })}
                  placeholder={`Slot #${idx + 1} (e.g., W-2 Statements)`}
                  aria-label={`Checklist slot #${idx + 1} label`}
                  className="py-1.5 text-xs"
                />
              </div>
              <div className="sm:col-span-4">
                <Input
                  type="text"
                  maxLength={200}
                  value={slot.description}
                  onChange={(e) =>
                    onUpdate(idx, { description: e.target.value })
                  }
                  placeholder="Optional instructions for client"
                  aria-label={`Checklist slot #${idx + 1} description`}
                  className="py-1.5 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <Checkbox
                  label="Required"
                  checked={slot.required}
                  onChange={(e) =>
                    onUpdate(idx, { required: e.target.checked })
                  }
                />
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1 sm:col-span-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={idx === 0}
                  onClick={() => onMove(idx, -1)}
                >
                  Up
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={idx === slots.length - 1}
                  onClick={() => onMove(idx, 1)}
                >
                  Down
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => onRemove(idx)}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
