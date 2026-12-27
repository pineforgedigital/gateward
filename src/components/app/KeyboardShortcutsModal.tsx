"use client";

import { Button, Modal } from "@/components/ui";

interface KeyboardShortcutsModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

interface ShortcutRow {
  readonly keys: readonly string[];
  readonly label: string;
  readonly detail: string;
}

const SHORTCUTS: readonly ShortcutRow[] = [
  {
    keys: ["Ctrl", "K"],
    label: "Quick search & actions",
    detail: "Jump to any workspace page, Client Folder, or template (Cmd + K on Mac).",
  },
  {
    keys: ["?"],
    label: "Keyboard shortcuts",
    detail: "Open or close this shortcuts reference anywhere in the workspace.",
  },
  {
    keys: ["Esc"],
    label: "Close active dialog",
    detail: "Dismiss modals, drawers, file previews, or the quick search menu.",
  },
  {
    keys: ["Ctrl", "Enter"],
    label: "Encrypt & send note",
    detail: "Submit the active secret note or Room message quickly (Cmd + Enter on Mac).",
  },
];

export function KeyboardShortcutsModal({
  isOpen,
  onClose,
}: KeyboardShortcutsModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      eyebrow="Workspace"
      title="Keyboard shortcuts"
      description="Move through Gateward faster without leaving the keyboard."
      size="md"
      footer={
        <div className="flex justify-end">
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {SHORTCUTS.map((item) => (
          <li
            key={item.label}
            className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-canvas/70 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-fg">{item.label}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-muted">
                {item.detail}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {item.keys.map((keyLabel, idx) => (
                <span key={keyLabel} className="inline-flex items-center gap-1">
                  {idx > 0 && <span className="text-[11px] text-muted">+</span>}
                  <kbd className="min-w-[1.6rem] rounded-md border border-border bg-canvas px-2 py-0.5 text-center font-mono text-[11px] font-medium tabular-nums text-fg shadow-2xs">
                    {keyLabel}
                  </kbd>
                </span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
