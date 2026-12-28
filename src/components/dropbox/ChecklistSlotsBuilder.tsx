"use client";

import { useState } from "react";
import type { ChecklistSlotDraft } from "@/components/dropbox/types";
import {
  Button,
  Checkbox,
  HelpTip,
  Input,
  PlusIcon,
  Textarea,
} from "@/components/ui";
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
  title = "Requested documents (optional)",
  helperText = "List the exact files you need so clients see a simple checklist and upload each item cleanly.",
}: ChecklistSlotsBuilderProps) {
  const [expandedDetailsByIdx, setExpandedDetailsByIdx] = useState<
    Record<number, boolean>
  >({});
  const [showRenameOverrideByIdx, setShowRenameOverrideByIdx] = useState<
    Record<number, boolean>
  >({});

  return (
    <div className="space-y-3 rounded-xl border border-border bg-canvas p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold tabular-nums text-fg">
            <span>
              {title} ({slots.length}/{MAX_CHECKLIST_SLOTS})
            </span>
            <HelpTip
              title="Requested documents"
              label="About requested documents"
              text="Creates a simple upload checklist on the client's page (for example: W-2s, 1099s, Photo ID). You can approve each file or request a clearer copy without sending a new link."
            />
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
          Add document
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
            const showRenameOverride =
              showRenameOverrideByIdx[idx] ?? Boolean(slot.renamePattern?.trim());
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
                      placeholder={`Document #${idx + 1} (e.g., W-2 Statements)`}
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
                      placeholder="Short note for client (optional)"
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
                      {isExpanded ? "Hide options" : "More options"}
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
                  <div className="space-y-3 border-t border-border pt-3">
                    <Textarea
                      id={`slot-instructions-${idx}`}
                      label="Instructions for client (optional)"
                      rows={2}
                      maxLength={400}
                      value={slot.instructions ?? ""}
                      onChange={(e) =>
                        onUpdate(idx, { instructions: e.target.value })
                      }
                      placeholder="e.g., Upload front and back together as a single PDF or clear photo."
                      className="text-xs"
                    />

                    <div className="space-y-2 rounded-lg border border-border bg-canvas p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
                          <span>Allowed file types (optional)</span>
                          <HelpTip
                            title="Allowed file types"
                            label="About allowed file types"
                            text="Pick the formats you expect (like PDF or images). Clients see a friendly reminder if they drop a different file type, or you can block other formats completely."
                          />
                        </span>
                      </div>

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
                              className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                isPresetActive
                                  ? "border-accent bg-accent-soft text-accent"
                                  : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid gap-2.5 pt-1 sm:grid-cols-2 sm:items-center">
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
                          placeholder="Custom extensions (e.g., pdf, jpg)"
                          aria-label={`Allowed file types for document #${idx + 1}`}
                          className="py-1.5 font-mono text-xs"
                        />
                        <Checkbox
                          label="Only accept selected file types"
                          checked={Boolean(slot.strictExtensions)}
                          onChange={(e) =>
                            onUpdate(idx, { strictExtensions: e.target.checked })
                          }
                        />
                      </div>
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={() =>
                          setShowRenameOverrideByIdx((prev) => ({
                            ...prev,
                            [idx]: !showRenameOverride,
                          }))
                        }
                        className="cursor-pointer text-[11px] font-medium text-muted underline-offset-2 transition-colors hover:text-fg hover:underline"
                      >
                        {showRenameOverride
                          ? "Hide custom filename format"
                          : "Override filename format for this document (advanced)"}
                      </button>

                      {showRenameOverride && (
                        <div className="mt-2">
                          <Input
                            id={`slot-rename-${idx}`}
                            type="text"
                            maxLength={80}
                            value={slot.renamePattern ?? ""}
                            onChange={(e) =>
                              onUpdate(idx, { renamePattern: e.target.value })
                            }
                            label="Custom filename format (browser-only)"
                            placeholder="{slot}_{date}_{index}"
                            error={!renameCheck.ok ? renameCheck.error : undefined}
                            hint="Available placeholders: {matter}, {slot}, {dropbox}, {date}, {index}, {orig}. Avoid typing client names here."
                            className="py-1.5 font-mono text-xs"
                          />
                        </div>
                      )}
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
