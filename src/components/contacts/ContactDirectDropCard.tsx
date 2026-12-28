"use client";

import type { FormEvent } from "react";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  EmptyState,
  EyeIcon,
  EyeOffIcon,
  InboxIcon,
  Input,
  LockIcon,
  ProgressBar,
  Select,
  StatusBadge,
  Textarea,
  Tooltip,
  UnlockIcon,
} from "@/components/ui";
import type {
  AcceptedContactItem,
  IncomingContactDropItem,
} from "@/lib/contacts/validation";
import type { BundleFileEntry } from "@/lib/crypto";
import type { PlanLimits } from "@/lib/entitlements/plans";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";
import {
  EXPIRATION_PRESETS,
  type DecryptedContactBundle,
  type ExpirationPresetId,
  type PayloadMode,
  type RevealedContactSecret,
} from "@/components/contacts/types";

interface ContactDirectDropCardProps {
  acceptedContacts: AcceptedContactItem[];
  incomingDrops: IncomingContactDropItem[];
  limits: PlanLimits;
  nowMs: number;
  // Outbound direct drop
  effectiveRecipientId: string;
  selectedRecipient: AcceptedContactItem | null;
  onRecipientChange: (contactUserId: string) => void;
  presetId: ExpirationPresetId;
  onPresetChange: (presetId: ExpirationPresetId) => void;
  mode: PayloadMode;
  onModeChange: (mode: PayloadMode) => void;
  secretText: string;
  onSecretTextChange: (value: string) => void;
  selectedFiles: File[];
  onSelectedFilesChange: (files: File[]) => void;
  canSendDrop: boolean;
  isSendingDrop: boolean;
  sendProgressLabel: string | null;
  sendSuccessMessage: string | null;
  onSendDirectDrop: (e: FormEvent<HTMLFormElement>) => void;
  onValidationError: (msg: string | null) => void;
  // Inbound unlock & decryption
  keysUnlocked: boolean;
  canUnlockWithPasskeyPrf: boolean;
  hasKdfSalt: boolean;
  unlockPassword: string;
  onUnlockPasswordChange: (value: string) => void;
  isUnlocking: boolean;
  onUnlockPrivateKey: (e: FormEvent<HTMLFormElement>) => void;
  onOpenUnlockModal: () => void;
  onLockKeys: () => void;
  decryptingDropId: string | null;
  decryptProgressLabel: string | null;
  decryptedBundle: DecryptedContactBundle | null;
  previewEntry: BundleFileEntry | null;
  onPreviewEntryChange: (entry: BundleFileEntry | null) => void;
  onDownloadEntry: (entry: BundleFileEntry) => void;
  onDownloadAllEntries: () => void;
  onWipeDecryptedRam: () => void;
  revealedSecret: RevealedContactSecret | null;
  showRevealedText: boolean;
  onToggleShowRevealedText: () => void;
  onDismissRevealedSecret: () => void;
  onCopyError: (msg: string) => void;
  onDecryptDrop: (item: IncomingContactDropItem) => void;
  onBurnDrop: (transferId: string) => void;
}

export function ContactDirectDropCard({
  acceptedContacts,
  incomingDrops,
  limits,
  nowMs,
  effectiveRecipientId,
  selectedRecipient,
  onRecipientChange,
  presetId,
  onPresetChange,
  mode,
  onModeChange,
  secretText,
  onSecretTextChange,
  selectedFiles,
  onSelectedFilesChange,
  canSendDrop,
  isSendingDrop,
  sendProgressLabel,
  sendSuccessMessage,
  onSendDirectDrop,
  onValidationError,
  keysUnlocked,
  canUnlockWithPasskeyPrf,
  hasKdfSalt,
  unlockPassword,
  onUnlockPasswordChange,
  isUnlocking,
  onUnlockPrivateKey,
  onOpenUnlockModal,
  onLockKeys,
  decryptingDropId,
  decryptProgressLabel,
  decryptedBundle,
  previewEntry,
  onPreviewEntryChange,
  onDownloadEntry,
  onDownloadAllEntries,
  onWipeDecryptedRam,
  revealedSecret,
  showRevealedText,
  onToggleShowRevealedText,
  onDismissRevealedSecret,
  onCopyError,
  onDecryptDrop,
  onBurnDrop,
}: ContactDirectDropCardProps) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <p className="text-xs font-medium text-accent">
            Direct delivery
          </p>
          <CardTitle>Send directly to a contact</CardTitle>
          <CardDescription>
            Send encrypted items directly to a verified contact&apos;s account
            without needing to share a separate link.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {acceptedContacts.length === 0 ? (
            <EmptyState
              icon={<InboxIcon className="h-5 w-5" />}
              title="No verified contacts available"
              description="Accept at least one contact pairing to send direct X25519 encrypted drops."
            />
          ) : (
            <form onSubmit={onSendDirectDrop} className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  id="drop-recipient"
                  label="Recipient Contact"
                  value={effectiveRecipientId}
                  onChange={(e) => onRecipientChange(e.target.value)}
                >
                  {acceptedContacts.map((c) => (
                    <option key={c.id} value={c.contactUserId}>
                      {c.email} (
                      {c.fingerprintVerified ? "Verified" : "Unverified"})
                    </option>
                  ))}
                </Select>

                <Select
                  id="drop-ttl"
                  label="Expiration Window"
                  value={presetId}
                  onChange={(e) =>
                    onPresetChange(e.target.value as ExpirationPresetId)
                  }
                >
                  {EXPIRATION_PRESETS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>

              {selectedRecipient && !selectedRecipient.fingerprintVerified && (
                <AlertBanner variant="warning">
                  Tip: You have not marked {selectedRecipient.email}&apos;s
                  SHA-256 key fingerprint as verified out-of-band yet.
                </AlertBanner>
              )}

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant={mode === "secret" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => onModeChange("secret")}
                >
                  Text Secret
                </Button>
                <Button
                  type="button"
                  variant={mode === "file" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => onModeChange("file")}
                >
                  File Upload
                </Button>
              </div>

              {mode === "secret" ? (
                <Textarea
                  id="drop-secret"
                  label="Encrypted Text Payload (Browser-Only)"
                  rows={4}
                  monospace
                  value={secretText}
                  onChange={(e) => onSecretTextChange(e.target.value)}
                  placeholder="Paste API key, recovery phrase, or confidential note..."
                />
              ) : (
                <MultiFileDropzone
                  inputId="contact-drop-file"
                  files={selectedFiles}
                  maxFiles={limits.maxFilesPerBundle}
                  maxTotalBytes={limits.maxTransferSizeBytes}
                  disabled={isSendingDrop}
                  onChange={onSelectedFilesChange}
                  onValidationError={onValidationError}
                  caption={`5 MiB encrypted chunk streaming (up to ${limits.maxFilesPerBundle} files, ${formatBytes(limits.maxTransferSizeBytes)} max)`}
                />
              )}

              {sendProgressLabel && (
                <ProgressBar
                  label={sendProgressLabel}
                  indeterminate
                  variant="accent"
                />
              )}

              {sendSuccessMessage && (
                <AlertBanner variant="success">{sendSuccessMessage}</AlertBanner>
              )}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  loading={isSendingDrop}
                  disabled={!canSendDrop}
                >
                  {isSendingDrop
                    ? "Encrypting & Sending..."
                    : "Send Direct Drop"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="text-xs font-medium text-accent">
              Direct inbox
            </p>
            <CardTitle>
              Incoming deliveries ({incomingDrops.length})
            </CardTitle>
          </div>

          {keysUnlocked ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status="unlocked" label="Identity Key Unlocked" />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onLockKeys}
                leftIcon={<LockIcon className="h-3.5 w-3.5" />}
              >
                Lock Keys
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {canUnlockWithPasskeyPrf && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onOpenUnlockModal}
                  leftIcon={<UnlockIcon className="h-3.5 w-3.5" />}
                >
                  Unlock with Passkey
                </Button>
              )}
              <form
                onSubmit={onUnlockPrivateKey}
                className="flex flex-wrap items-center gap-2"
              >
                <Input
                  type="password"
                  required
                  value={unlockPassword}
                  onChange={(e) => onUnlockPasswordChange(e.target.value)}
                  placeholder="Account password to unlock X25519 key"
                  aria-label="Account password to unlock X25519 key"
                  wrapperClassName="w-64"
                  className="py-1.5 text-xs"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isUnlocking}
                  disabled={!hasKdfSalt}
                >
                  {isUnlocking ? "Unlocking..." : "Unlock Private Key"}
                </Button>
              </form>
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          {decryptProgressLabel && (
            <ProgressBar
              label={decryptProgressLabel}
              indeterminate
              variant="accent"
            />
          )}

          {keysUnlocked && decryptedBundle && (
            <div className="space-y-3 rounded-lg border border-accent/40 bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-xs text-accent">
                    AES-256-GCM integrity verified ·{" "}
                    {decryptedBundle.files.length}{" "}
                    {decryptedBundle.files.length === 1 ? "file" : "files"} in
                    RAM ({formatBytes(decryptedBundle.totalSizeBytes)})
                  </p>
                  <p className="font-mono text-[11px] text-muted">
                    From {decryptedBundle.senderEmail ?? "paired contact"}
                    {decryptedBundle.burnedOnReveal
                      ? " · Burned after viewing"
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {decryptedBundle.files.length > 1 && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={onDownloadAllEntries}
                    >
                      Download All
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={onWipeDecryptedRam}
                  >
                    Wipe RAM
                  </Button>
                </div>
              </div>

              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {decryptedBundle.files.map((entry, idx) => {
                  const previewInfo = classifyPreviewableFile(
                    entry.name,
                    entry.mimeType,
                    entry.size,
                  );
                  const canPreview = previewInfo.kind !== "unsupported";

                  return (
                    <li
                      key={`${entry.name}-${entry.byteOffset}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-fg">
                          {entry.name}
                        </p>
                        <p className="font-mono text-[11px] text-muted">
                          {formatBytes(entry.size)}
                          {canPreview
                            ? ` · ${previewInfo.label} previewable`
                            : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {canPreview && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => onPreviewEntryChange(entry)}
                          >
                            Preview in RAM
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => onDownloadEntry(entry)}
                        >
                          Download
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <FilePreviewModal
            file={keysUnlocked ? previewEntry : null}
            decryptedChunks={
              keysUnlocked && decryptedBundle ? decryptedBundle.chunks : null
            }
            onClose={() => onPreviewEntryChange(null)}
            onDownload={onDownloadEntry}
          />

          {keysUnlocked && revealedSecret && (
            <div className="space-y-3 rounded-lg border border-accent/40 bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-accent">
                  Decrypted Secret from{" "}
                  {revealedSecret.senderEmail ?? "paired contact"}
                  {revealedSecret.burnedOnReveal
                    ? " · Burned after viewing"
                    : ""}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={onToggleShowRevealedText}
                    leftIcon={
                      showRevealedText ? (
                        <EyeOffIcon className="h-3.5 w-3.5" />
                      ) : (
                        <EyeIcon className="h-3.5 w-3.5" />
                      )
                    }
                  >
                    {showRevealedText ? "Hide" : "Show"}
                  </Button>
                  <CopyButton
                    value={revealedSecret.text}
                    label="Copy"
                    copiedLabel="Copied"
                    sensitive
                    autoClearSeconds={30}
                    size="sm"
                    onError={onCopyError}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onDismissRevealedSecret}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs whitespace-pre-wrap break-all text-fg">
                {showRevealedText
                  ? revealedSecret.text
                  : "••••••••••••••••••••••••••••••••"}
              </pre>
            </div>
          )}

          {incomingDrops.length === 0 ? (
            <EmptyState
              icon={<InboxIcon className="h-5 w-5" />}
              title="No incoming contact drops yet"
              description="Direct drops encrypted to your public key from paired contacts will appear here."
            />
          ) : (
            <div className="divide-y divide-border">
              {incomingDrops.map((item) => {
                const isAvailable =
                  item.liveStatus === "active" || item.liveStatus === "viewed";
                const isDecrypting = decryptingDropId === item.id;

                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge
                          status={
                            item.liveStatus === "burned"
                              ? "burned"
                              : item.liveStatus === "expired"
                                ? "expired"
                                : item.liveStatus === "viewed"
                                  ? "viewed"
                                  : "active"
                          }
                          label={item.liveStatus}
                        />
                        {item.burnAfterView && (
                          <Badge variant="warning">Delete after viewing</Badge>
                        )}
                        <span className="text-sm font-semibold text-fg">
                          From {item.senderEmail ?? "former contact"}
                        </span>
                        <span className="font-mono text-xs text-muted">
                          {item.id}
                        </span>
                      </div>

                      <p className="font-mono text-xs text-muted">
                        {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                        {item.chunkCount === 1 ? "chunk" : "chunks"} · Downloads:{" "}
                        {item.downloadCount} ·{" "}
                        {isAvailable
                          ? formatRemainingTime(item.expiresAt, nowMs)
                          : item.storagePurgedAt
                            ? "Storage purged"
                            : item.liveStatus}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {isAvailable && (
                        <>
                          <Tooltip
                            enabled={!keysUnlocked}
                            align="end"
                            icon={<LockIcon className="h-3.5 w-3.5 shrink-0 text-accent" />}
                            title="Vault is locked"
                            content="Unlock your vault to open and download this file."
                            actionLabel="Unlock vault"
                            onAction={onOpenUnlockModal}
                          >
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              loading={isDecrypting}
                              disabled={!keysUnlocked || isDecrypting}
                              leftIcon={
                                !keysUnlocked ? (
                                  <LockIcon className="h-3.5 w-3.5" />
                                ) : undefined
                              }
                              onClick={() => onDecryptDrop(item)}
                            >
                              {isDecrypting
                                ? "Decrypting..."
                                : "Decrypt & View/Download"}
                            </Button>
                          </Tooltip>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            onClick={() => onBurnDrop(item.id)}
                          >
                            Revoke / Burn
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
