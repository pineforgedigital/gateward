"use client";

import { PublicDropboxChecklistSection } from "@/components/dropbox/PublicDropboxChecklistSection";
import { PublicDropboxDeliveredCard } from "@/components/dropbox/PublicDropboxDeliveredCard";
import { usePublicDropboxUpload } from "@/components/dropbox/usePublicDropboxUpload";
import { DocumentCaptureModal } from "@/components/shared/DocumentCaptureModal";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { PhoneScanQrModal } from "@/components/shared/PhoneScanQrModal";
import { RequestNewLinkHelper } from "@/components/shared/RequestNewLinkHelper";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import { TransferProgressPanel } from "@/components/shared/TransferProgressPanel";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Checkbox,
  Input,
  ShieldIcon,
  Textarea,
} from "@/components/ui";
import { MAX_INTAKE_VALUE_CHARS } from "@/lib/crypto";
import type {
  DropboxChecklistSlotPublic,
  DropboxIntakeField,
} from "@/lib/dropboxes/validation";
import { formatBytes } from "@/lib/transfers/format";

export interface PublicDropboxInfo {
  id: string;
  title: string;
  isTeam?: boolean;
  organizationName?: string | null;
  quorumThreshold?: number | null;
  maxSizeBytes: number;
  acceptsNewSubmissions?: boolean;
  intakeSchema?: DropboxIntakeField[] | null;
  checklistSlots?: DropboxChecklistSlotPublic[];
  expiresAt: string;
  ownerPublicKey: string | null;
  ownerKeyVersion?: number | null;
  recipients?:
    | { userId: string; publicKey: string; keyVersion?: number }[]
    | null;
}

interface PublicDropboxUploaderProps {
  dropboxId?: string;
  dropbox: PublicDropboxInfo | null;
  initialSlotKey?: string | null;
}

export function PublicDropboxUploader({
  dropboxId,
  dropbox,
  initialSlotKey = null,
}: PublicDropboxUploaderProps) {
  const uploader = usePublicDropboxUpload({
    dropbox,
    initialSlotKey,
  });

  if (!dropbox) {
    return (
      <Card padding="lg" className="space-y-4">
        <div>
          <Badge variant="neutral" size="sm">
            Upload portal unavailable
          </Badge>
          <h1 className="mt-3 text-xl font-semibold text-fg">
            No longer accepting files
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
            This upload link is no longer active. That usually happens for one
            of these reasons:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-fg-secondary">
            <li>The request reached its scheduled expiration time.</li>
            <li>The maximum number of submissions was received.</li>
            <li>The sender closed this upload portal manually.</li>
          </ul>
        </div>
        <RequestNewLinkHelper
          kind="dropbox"
          resourceId={dropboxId}
          reason="unavailable"
        />
      </Card>
    );
  }

  const activeDropbox = dropbox;

  if (uploader.deliveredTransferId) {
    return (
      <PublicDropboxDeliveredCard
        dropboxTitle={activeDropbox.title}
        deliveredTransferId={uploader.deliveredTransferId}
        isQuorum={uploader.isQuorum}
        quorumThreshold={activeDropbox.quorumThreshold}
        recipientsCount={activeDropbox.recipients?.length}
        lastDeliveredSlotLabel={uploader.lastDeliveredSlotLabel}
        hasChecklist={uploader.hasChecklist}
        onReset={uploader.resetDeliveredState}
      />
    );
  }

  return (
    <Card padding="lg">
      <form
        onSubmit={(e) => void uploader.handleSubmit(e)}
        className="space-y-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent" size="sm" dot>
                Private upload request
              </Badge>
              {uploader.isQuorum ? (
                <Badge variant="info" size="sm">
                  {activeDropbox.quorumThreshold} of{" "}
                  {activeDropbox.recipients?.length ?? "?"} team members must
                  approve before opening
                </Badge>
              ) : activeDropbox.isTeam && activeDropbox.recipients ? (
                <Badge variant="neutral" size="sm">
                  Shared with {activeDropbox.recipients.length} team{" "}
                  {activeDropbox.recipients.length === 1 ? "member" : "members"}
                </Badge>
              ) : null}
            </div>

            <h1 className="mt-3 text-xl font-semibold text-fg sm:text-2xl">
              {activeDropbox.title}
            </h1>

            <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
              No account needed. Select files or scan pages below — everything
              is protected directly inside your browser before it uploads. Up
              to{" "}
              <span className="font-medium text-fg">
                {formatBytes(activeDropbox.maxSizeBytes)}
              </span>
              .
            </p>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => uploader.openQrForSlot()}
          >
            Scan with phone
          </Button>
        </div>

        {uploader.hasChecklist && (
          <PublicDropboxChecklistSection
            slots={uploader.slots}
            selectedSlot={uploader.selectedSlot}
            selectedSlotId={uploader.selectedSlotId}
            submittedOrApprovedCount={uploader.submittedOrApprovedCount}
            approvedSlotCount={uploader.approvedSlotCount}
            acceptsNewSubmissions={uploader.acceptsNewSubmissions}
            isUploading={uploader.isUploading}
            onSelectSlot={(slotId) => {
              uploader.setSelectedSlotId(slotId);
              uploader.setAllowFormatMismatchOverride(false);
              uploader.setErrorMessage(null);
            }}
            onTakePhotoForSlot={(slotId) => {
              uploader.setSelectedSlotId(slotId);
              uploader.setAllowFormatMismatchOverride(false);
              uploader.setShowCaptureModal(true);
            }}
            onOpenQrForSlot={uploader.openQrForSlot}
          />
        )}

        {uploader.intakeFields.length > 0 && (
          <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4">
            <p className="text-xs font-semibold text-fg-secondary">
              Questions from the sender (protected end-to-end)
            </p>
            {uploader.intakeFields.map((field) => {
              const inputId = `intake-${field.key}`;
              const val = uploader.intakeValues[field.key] ?? "";
              if (field.kind === "textarea") {
                return (
                  <Textarea
                    key={field.key}
                    id={inputId}
                    label={field.label}
                    required={field.required}
                    rows={3}
                    maxLength={MAX_INTAKE_VALUE_CHARS}
                    disabled={uploader.isUploading}
                    value={val}
                    onChange={(e) =>
                      uploader.setIntakeValues((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                  />
                );
              }
              return (
                <Input
                  key={field.key}
                  id={inputId}
                  type="text"
                  label={field.label}
                  required={field.required}
                  maxLength={MAX_INTAKE_VALUE_CHARS}
                  disabled={uploader.isUploading}
                  value={val}
                  onChange={(e) =>
                    uploader.setIntakeValues((prev) => ({
                      ...prev,
                      [field.key]: e.target.value,
                    }))
                  }
                />
              );
            })}
          </div>
        )}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-fg-secondary">
              {uploader.selectedSlot
                ? `Files for "${uploader.selectedSlot.label}"`
                : "Select or scan files to encrypt"}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={
                uploader.isUploading ||
                (uploader.hasChecklist && !uploader.selectedSlot)
              }
              onClick={() => uploader.setShowCaptureModal(true)}
            >
              Take photo / scan pages
            </Button>
          </div>

          <MultiFileDropzone
            inputId="dropbox-file-input"
            files={uploader.selectedFiles}
            maxTotalBytes={activeDropbox.maxSizeBytes}
            accept={uploader.acceptAttribute}
            disabled={uploader.isUploading}
            onChange={(nextFiles) => {
              uploader.setSelectedFiles(nextFiles);
              uploader.setAllowFormatMismatchOverride(false);
              uploader.setErrorMessage(null);
            }}
            onValidationError={(msg) => uploader.setErrorMessage(msg)}
            caption="Encrypted in 5 MiB chunks directly in browser RAM (single file or up to 50 bundled files)"
          />

          {uploader.selectedFiles.length > 0 &&
            !uploader.extensionCheck.allMatch &&
            uploader.selectedSlot && (
              <AlertBanner
                variant={
                  uploader.selectedSlot.strictExtensions ? "danger" : "warning"
                }
              >
                <div className="space-y-2">
                  <p>
                    {uploader.selectedSlot.strictExtensions
                      ? `This document slot requires ${uploader.acceptedSlotExtensions.map((e) => `.${e}`).join(", ")} files. Please replace: ${uploader.extensionCheck.mismatched.map((f) => f.name).join(", ")}.`
                      : `Expected ${uploader.acceptedSlotExtensions.map((e) => `.${e}`).join(", ")} for "${uploader.selectedSlot.label}". Selected file(s) may not match: ${uploader.extensionCheck.mismatched.map((f) => f.name).join(", ")}.`}
                  </p>
                  {!uploader.selectedSlot.strictExtensions && (
                    <Checkbox
                      id="dropbox-format-override"
                      label="Upload anyway despite format mismatch"
                      checked={uploader.allowFormatMismatchOverride}
                      onChange={(e) =>
                        uploader.setAllowFormatMismatchOverride(
                          e.target.checked,
                        )
                      }
                    />
                  )}
                </div>
              </AlertBanner>
            )}
        </div>

        {uploader.progress && (
          <TransferProgressPanel
            label={uploader.progress.label}
            completedChunks={uploader.progress.completedChunks}
            totalChunks={uploader.progress.totalChunks}
            indeterminate={uploader.progress.indeterminate}
            telemetry={uploader.telemetry}
            canPause={
              uploader.telemetry !== null && !uploader.progress.indeterminate
            }
            onPause={uploader.handlePauseUpload}
            onResume={uploader.handleResumeUpload}
            onCancel={uploader.handleCancelUpload}
          />
        )}

        {uploader.errorMessage && (
          <AlertBanner
            variant="danger"
            action={
              uploader.canRetryRemaining ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={uploader.isUploading}
                  onClick={() => void uploader.handleRetryRemainingUpload()}
                >
                  Retry remaining chunks
                </Button>
              ) : undefined
            }
          >
            {uploader.errorMessage}
          </AlertBanner>
        )}

        <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <ShieldIcon className="h-3.5 w-3.5 text-accent" />
            <span>Files auto-delete 24h after receipt</span>
          </span>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={uploader.isUploading}
            loadingLabel="Encrypting & uploading..."
            disabled={
              uploader.selectedFiles.length === 0 ||
              uploader.isUploading ||
              (uploader.hasChecklist && !uploader.selectedSlot) ||
              uploader.blockedByExtensionMismatch
            }
            className="w-full sm:w-auto"
          >
            {uploader.selectedSlot
              ? `Send files for "${uploader.selectedSlot.label}"`
              : "Send files securely"}
          </Button>
        </div>

        <SecurityDetailsDisclosure
          title="How this is protected"
          summaryHint="Technical details"
          items={[
            { label: "Upload portal ID", value: activeDropbox.id, mono: true },
            {
              label: "Encryption",
              value: uploader.isQuorum
                ? `X25519 + ${activeDropbox.quorumThreshold}-of-${activeDropbox.recipients?.length ?? "?"} team approval threshold`
                : "End-to-end X25519 + AES-256-GCM (5 MiB chunks)",
            },
          ]}
        />
      </form>

      <PhoneScanQrModal
        isOpen={uploader.qrModalTarget !== null}
        onClose={() => uploader.setQrModalTarget(null)}
        title={uploader.qrModalTarget?.title ?? "Scan with phone"}
        description={
          uploader.qrModalTarget?.description ??
          "Scan this QR code with your phone camera."
        }
        targetUrl={uploader.qrModalTarget?.url ?? ""}
      />

      <DocumentCaptureModal
        isOpen={uploader.showCaptureModal}
        onClose={() => uploader.setShowCaptureModal(false)}
        maxBytes={activeDropbox.maxSizeBytes}
        title={
          uploader.selectedSlot
            ? `Capture pages for "${uploader.selectedSlot.label}"`
            : "Scan or photograph document pages"
        }
        onConfirmFiles={(capturedFiles) => {
          uploader.setSelectedFiles((prev) =>
            [...prev, ...capturedFiles].slice(0, 50),
          );
          uploader.setErrorMessage(null);
        }}
      />
    </Card>
  );
}
