"use client";

import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import {
  AlertBanner,
  Button,
  Card,
  Input,
  LockIcon,
  Textarea,
} from "@/components/ui";
import type { PayloadMode } from "@/components/send/types";
import {
  TRANSFER_LABEL_MAX_CHARS,
  TRANSFER_MAX_TAGS,
  TRANSFER_NOTE_MAX_CHARS,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";

interface SendPayloadComposerProps {
  mode: PayloadMode;
  secretText: string;
  secretBytesLength: number;
  selectedFiles: File[];
  maxUploadBytes: number;
  maxFilesPerBundle: number;
  isSubmitting: boolean;
  showLabelSection: boolean;
  privateLabel: string;
  privateTagsInput: string;
  privateNote: string;
  isUnlocked: boolean;
  canUnlockVault: boolean;
  onSecretChange: (value: string) => void;
  onFilesChange: (files: File[]) => void;
  onValidationError: (message: string | null) => void;
  onToggleLabelSection: () => void;
  onPrivateLabelChange: (value: string) => void;
  onPrivateTagsChange: (value: string) => void;
  onPrivateNoteChange: (value: string) => void;
  onOpenUnlockModal: () => void;
}

export function SendPayloadComposer({
  mode,
  secretText,
  secretBytesLength,
  selectedFiles,
  maxUploadBytes,
  maxFilesPerBundle,
  isSubmitting,
  showLabelSection,
  privateLabel,
  privateTagsInput,
  privateNote,
  isUnlocked,
  canUnlockVault,
  onSecretChange,
  onFilesChange,
  onValidationError,
  onToggleLabelSection,
  onPrivateLabelChange,
  onPrivateTagsChange,
  onPrivateNoteChange,
  onOpenUnlockModal,
}: SendPayloadComposerProps) {
  return (
    <div className="space-y-4">
      {mode === "secret" ? (
        <Textarea
          id="secret-textarea"
          label="Secret / Password / API Key"
          labelAction={
            <span className="font-mono text-xs text-muted">
              {formatBytes(secretBytesLength)}
            </span>
          }
          monospace
          rows={7}
          disabled={isSubmitting}
          value={secretText}
          onChange={(e) => onSecretChange(e.target.value)}
          placeholder="Paste credentials, .env entries, or sensitive notes..."
        />
      ) : (
        <div className="space-y-2">
          <span className="block font-mono text-[11px] font-medium tracking-wider text-muted uppercase">
            Encrypted Files or Multi-File Bundle (5 MiB chunk streaming)
          </span>
          <MultiFileDropzone
            inputId="transfer-file-input"
            files={selectedFiles}
            maxTotalBytes={maxUploadBytes}
            maxFiles={maxFilesPerBundle}
            disabled={isSubmitting}
            onChange={onFilesChange}
            onValidationError={onValidationError}
          />
        </div>
      )}

      {/* Optional KEK-Encrypted Private Dashboard Label */}
      <Card variant="subtle" padding="sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-fg">
              Private Dashboard Label (Zero-Knowledge)
            </p>
            <p className="text-[11px] text-muted">
              Encrypted with your account KEK for your own dashboard search —
              never visible to recipients or the server.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onToggleLabelSection}
          >
            {showLabelSection ? "Hide Label" : "+ Add Label"}
          </Button>
        </div>

        {showLabelSection && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            {!isUnlocked ? (
              <AlertBanner
                variant="warning"
                action={
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={!canUnlockVault}
                    onClick={onOpenUnlockModal}
                    leftIcon={<LockIcon className="h-3.5 w-3.5" />}
                  >
                    Unlock Vault
                  </Button>
                }
              >
                Unlock your Vault in RAM to attach a KEK-encrypted label, or
                send without one.
              </AlertBanner>
            ) : (
              <>
                <Input
                  id="transfer-private-label"
                  type="text"
                  label="Private Label"
                  maxLength={TRANSFER_LABEL_MAX_CHARS}
                  disabled={isSubmitting}
                  value={privateLabel}
                  onChange={(e) => onPrivateLabelChange(e.target.value)}
                  placeholder="e.g., Acme Corp Q4 Tax Package"
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    id="transfer-private-tags"
                    type="text"
                    label={`Tags (comma-separated, max ${TRANSFER_MAX_TAGS})`}
                    disabled={isSubmitting}
                    value={privateTagsInput}
                    onChange={(e) => onPrivateTagsChange(e.target.value)}
                    placeholder="finance, q4, acme"
                  />
                  <Input
                    id="transfer-private-note"
                    type="text"
                    label="Private Note (optional)"
                    maxLength={TRANSFER_NOTE_MAX_CHARS}
                    disabled={isSubmitting}
                    value={privateNote}
                    onChange={(e) => onPrivateNoteChange(e.target.value)}
                    placeholder="Sent to CFO for review"
                  />
                </div>
              </>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
