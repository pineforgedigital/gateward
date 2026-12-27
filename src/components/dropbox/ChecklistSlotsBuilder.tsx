"use client";

import { useState } from "react";
import type { ChecklistSlotDraft } from "@/components/dropbox/types";
import { Button, Checkbox, Input, PlusIcon, Textarea } from "@/components/ui";
import {
  EXTENSION_PRESETS,
  normalizeAcceptedExtensions,
} from "@/lib/dropboxes/format-hints";
import { validateRenamePattern } from "@/lib/dropboxes/rename-pattern";
import { MAX_CHECKLIST_SLOTS } from "@/lib/dropboxes/validation";

interface ChecklistSlotsBuilderProps {
  slots: readonly ChecklistSlotDraft[];
  onAdd: () => void;
  onUpdate: (index: number, patch: Partial<ChecklistSlotDraft>) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (index: number) => void;
  title?: string;
  helperText?: string;
}

function parseExtensionTokens(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return normalizeAcceptedExtensions(raw.split(/[\s,;]+/));
}

function toggleExtensionPresetList(
  rawInput: string | undefined,
  presetExtensions: readonly string[],
): string {
  const current = parseExtensionTokens(rawInput);
  const currentSet = new Set(current);
  const allSelected = presetExtensions.every((ext) => currentSet.has(ext));
  if (allSelected) {
    const removeSet = new Set(presetExtensions);
    return current.filter((ext) => !removeSet.has(ext)).join(", ");
  }
  return normalizeAcceptedExtensions([...current, ...presetExtensions]).join(", ");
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
  const [expandedDetailsByIdx, setExpandedDetailsByIdx] = useState<
    Record<number, boolean>
  >({});

  return (
    <div className="space-y-3 rounded-xl border border-border bg-canvas p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold tabular-nums text-fg">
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
          {slots.map((slot, idx) => {
            const hasDetails = Boolean(
              slot.instructions?.trim() ||
                slot.acceptedExtensionsInput?.trim() ||
                slot.strictExtensions ||
                slot.renamePattern?.trim(),
            );
            const isExpanded = expandedDetailsByIdx[idx] ?? hasDetails;
            const renameCheck = validateRenamePattern(slot.renamePattern);

            return (
              <div
                key={`checklist-slot-draft-${idx}`}
                className="space-y-2.5 rounded-lg border border-border bg-surface p-3"
              >
                <div className="grid gap-2.5 sm:grid-cols-12 sm:items-center">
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
                  <div className="sm:col-span-3">
                    <Input
                      type="text"
                      maxLength={200}
                      value={slot.description}
                      onChange={(e) =>
                        onUpdate(idx, { description: e.target.value })
                      }
                      placeholder="Short summary (optional)"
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
                  <div className="flex flex-wrap items-center justify-end gap-1 sm:col-span-3">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setExpandedDetailsByIdx((prev) => ({
                          ...prev,
                          [idx]: !isExpanded,
                        }))
                      }
                    >
                      {isExpanded ? "Hide hints" : "Format & rename"}
                    </Button>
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

                {isExpanded && (
                  <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <Textarea
                        id={`slot-instructions-${idx}`}
                        label="Client upload instructions (optional)"
                        rows={2}
                        maxLength={400}
                        value={slot.instructions ?? ""}
                        onChange={(e) =>
                          onUpdate(idx, { instructions: e.target.value })
                        }
                        placeholder="e.g., Upload front and back together as a single PDF or clear JPG photo."
                        className="text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Input
                        id={`slot-extensions-${idx}`}
                        type="text"
                        maxLength={120}
                        value={slot.acceptedExtensionsInput ?? ""}
                        onChange={(e) =>
                          onUpdate(idx, {
                            acceptedExtensionsInput: e.target.value,
                          })
                        }
                        label="Accepted file formats (optional)"
                        placeholder="pdf, jpg, png"
                        className="py-1.5 font-mono text-xs"
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        {EXTENSION_PRESETS.map((preset) => {
                          const currentSet = new Set(
                            parseExtensionTokens(slot.acceptedExtensionsInput),
                          );
                          const isPresetActive = preset.extensions.every((ext) =>
                            currentSet.has(ext),
                          );
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              aria-pressed={isPresetActive}
                              onClick={() =>
                                onUpdate(idx, {
                                  acceptedExtensionsInput:
                                    toggleExtensionPresetList(
                                      slot.acceptedExtensionsInput,
                                      preset.extensions,
                                    ),
                                })
                              }
                              className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                isPresetActive
                                  ? "border-accent bg-accent-soft text-accent"
                                  : "border-border bg-surface-subtle text-fg-secondary hover:border-accent hover:text-fg"
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                      <Checkbox
                        label="Block non-matching formats strictly"
                        checked={Boolean(slot.strictExtensions)}
                        onChange={(e) =>
                          onUpdate(idx, { strictExtensions: e.target.checked })
                        }
                      />
                    </div>

                    <div>
                      <Input
                        id={`slot-rename-${idx}`}
                        type="text"
                        maxLength={80}
                        value={slot.renamePattern ?? ""}
                        onChange={(e) =>
                          onUpdate(idx, { renamePattern: e.target.value })
                        }
                        label="Download rename pattern (optional, browser-only)"
                        placeholder="{matter}_{slot}_{date}_{index}"
                        error={!renameCheck.ok ? renameCheck.error : undefined}
                        hint="Tokens: {matter}, {slot}, {dropbox}, {date}, {index}, {orig}. Use tokens only and avoid client names."
                        className="py-1.5 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
