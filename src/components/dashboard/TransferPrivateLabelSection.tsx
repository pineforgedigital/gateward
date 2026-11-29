"use client";

import { AlertBanner, Badge, Button, Input, Textarea } from "@/components/ui";
import {
  TRANSFER_LABEL_MAX_CHARS,
  TRANSFER_MAX_TAGS,
  TRANSFER_NOTE_MAX_CHARS,
  type TransferLabelPayload,
} from "@/lib/crypto";
import type { DashboardTransferItem } from "@/lib/transfers/status";

interface TransferPrivateLabelSectionProps {
  item: DashboardTransferItem;
  decryptedLabel: TransferLabelPayload | null;
  isUnlocked: boolean;
  canUnlockVault: boolean;
  isEditingLabel: boolean;
  labelInput: string;
  tagsInput: string;
  noteInput: string;
  isSavingLabel: boolean;
  labelError: string | null;
  onOpenUnlockModal: () => void;
  onOpenLabelEditor: () => void;
  onCancelEdit: () => void;
  onLabelInputChange: (value: string) => void;
  onTagsInputChange: (value: string) => void;
  onNoteInputChange: (value: string) => void;
  onSaveLabel: (event: React.FormEvent<HTMLFormElement>) => void;
  onClearLabel: () => void;
}

export function TransferPrivateLabelSection({
  item,
  decryptedLabel,
  isUnlocked,
  canUnlockVault,
  isEditingLabel,
  labelInput,
  tagsInput,
  noteInput,
  isSavingLabel,
  labelError,
  onOpenUnlockModal,
  onOpenLabelEditor,
  onCancelEdit,
  onLabelInputChange,
  onTagsInputChange,
  onNoteInputChange,
  onSaveLabel,
  onClearLabel,
}: TransferPrivateLabelSectionProps) {
  return (
    <section className="rounded-md border border-border bg-surface-subtle p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted">
          Private label &amp; notes
        </p>
        {item.canEditLabel && isUnlocked && !isEditingLabel && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onOpenLabelEditor}
          >
            {item.encryptedSenderLabel ? "Edit Label" : "+ Add Label"}
          </Button>
        )}
      </div>

      {!item.canEditLabel ? (
        <p className="mt-2 text-xs text-muted">
          Received from a verified contact — sender private labels are encrypted
          exclusively under the sender&apos;s KEK.
        </p>
      ) : !isUnlocked ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-surface p-3">
          <p className="text-xs text-fg-secondary">
            {item.encryptedSenderLabel
              ? "Encrypted private label stored. Unlock Vault to decrypt or edit."
              : "Unlock Vault to attach an encrypted private label to this transfer."}
          </p>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!canUnlockVault}
            onClick={onOpenUnlockModal}
          >
            Unlock Vault
          </Button>
        </div>
      ) : isEditingLabel ? (
        <form onSubmit={onSaveLabel} className="mt-3 space-y-3">
          <Input
            id="drawer-label-input"
            type="text"
            label="Label"
            required
            maxLength={TRANSFER_LABEL_MAX_CHARS}
            value={labelInput}
            onChange={(e) => onLabelInputChange(e.target.value)}
            placeholder="e.g., Prod API Token — Acme"
          />
          <Input
            id="drawer-tags-input"
            type="text"
            label={`Tags (comma-separated, max ${TRANSFER_MAX_TAGS})`}
            value={tagsInput}
            onChange={(e) => onTagsInputChange(e.target.value)}
            placeholder="client, urgent, prod"
          />
          <Textarea
            id="drawer-note-input"
            label="Note (optional)"
            rows={2}
            maxLength={TRANSFER_NOTE_MAX_CHARS}
            value={noteInput}
            onChange={(e) => onNoteInputChange(e.target.value)}
            placeholder="Private context only readable with your KEK"
          />

          {labelError && <AlertBanner variant="danger">{labelError}</AlertBanner>}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {item.encryptedSenderLabel ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={isSavingLabel}
                onClick={onClearLabel}
              >
                Clear Label
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSavingLabel}
                onClick={onCancelEdit}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={isSavingLabel}
                loadingLabel="Encrypting..."
                disabled={isSavingLabel || !labelInput.trim()}
              >
                Encrypt &amp; Save
              </Button>
            </div>
          </div>
        </form>
      ) : decryptedLabel ? (
        <div className="mt-2 space-y-2">
          <p className="text-sm font-medium text-fg">{decryptedLabel.label}</p>
          {decryptedLabel.note && (
            <p className="text-xs leading-relaxed text-fg-secondary">
              {decryptedLabel.note}
            </p>
          )}
          {decryptedLabel.tags && decryptedLabel.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {decryptedLabel.tags.map((tag) => (
                <Badge key={tag} variant="neutral" size="sm">
                  #{tag}
                </Badge>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted">No private label attached yet.</p>
      )}
    </section>
  );
}
