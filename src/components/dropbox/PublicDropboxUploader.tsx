"use client";

import { useRef, type ChangeEvent } from "react";
import { PublicDropboxChecklistSection } from "@/components/dropbox/PublicDropboxChecklistSection";
import { PublicDropboxDeliveredCard } from "@/components/dropbox/PublicDropboxDeliveredCard";
import { usePublicDropboxUpload } from "@/components/dropbox/usePublicDropboxUpload";
import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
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
import { formatRecipientMessage } from "@/lib/i18n/recipient";
import { formatBytes } from "@/lib/transfers/format";

export interface PublicDropboxInfo {
  id: string;
  title: string;
  paused?: boolean;
  isTeam?: boolean;
  organizationName?: string | null;
  quorumThreshold?: number | null;
  maxSizeBytes: number;
  acceptsNewSubmissions?: boolean;
  allowPartialSubmission?: boolean;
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
  const { t } = useRecipientLocale();
  const d = t.dropbox;
  const uploader = usePublicDropboxUpload({
    dropbox,
    initialSlotKey,
  });
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);
  const mobileLibraryInputRef = useRef<HTMLInputElement | null>(null);

  function appendCapturedOrPickedFiles(nextIncoming: File[]) {
    if (nextIncoming.length === 0 || !dropbox) {
      return;
    }
    if (uploader.hasChecklist && uploader.captureTargetSlotId) {
      uploader.appendFilesForSlot(uploader.captureTargetSlotId, nextIncoming);
      return;
    }
    const merged = [...uploader.selectedFiles, ...nextIncoming];
    if (merged.length > 50) {
      uploader.setErrorMessage(
        "A maximum of 50 files can be attached to one upload.",
      );
      return;
    }
    const combinedBytes = merged.reduce((sum, f) => sum + f.size, 0);
    if (combinedBytes > dropbox.maxSizeBytes) {
      uploader.setErrorMessage(
        `Total size (${formatBytes(combinedBytes)}) exceeds the ${formatBytes(dropbox.maxSizeBytes)} limit.`,
      );
      return;
    }
    uploader.setSelectedFiles(merged);
    uploader.setAllowFormatMismatchOverride(false);
    uploader.setErrorMessage(null);
  }

  function handleDirectFileAppend(event: ChangeEvent<HTMLInputElement>) {
    const incoming = Array.from(event.target.files ?? []);
    event.target.value = "";
    appendCapturedOrPickedFiles(incoming);
  }

  if (!dropbox) {
    return (
      <Card padding="lg" className="space-y-4 gw-shadow-hero">
        <div>
          <Badge variant="neutral" size="sm">
            {d.unavailableBadge}
          </Badge>
          <h1 className="mt-3 font-display text-xl font-semibold tracking-[-0.025em] text-fg">
            {d.unavailableHeading}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
            {d.unavailableIntro}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-fg-secondary">
            <li>{d.unavailableBulletExpired}</li>
            <li>{d.unavailableBulletLimit}</li>
            <li>{d.unavailableBulletClosed}</li>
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

  if (activeDropbox.paused) {
    return (
      <Card padding="lg" className="space-y-4 gw-shadow-hero">
        <div>
          <Badge variant="warning" size="sm">
            {d.pausedBadge}
          </Badge>
          <h1 className="mt-3 font-display text-xl font-semibold tracking-[-0.025em] text-fg">
            {activeDropbox.title}
          </h1>
          <p className="mt-2 text-sm font-medium text-fg">{d.pausedHeading}</p>
          <p className="mt-1 text-sm leading-relaxed text-fg-secondary">
            {d.pausedBody}
          </p>
        </div>
      </Card>
    );
  }

  if (uploader.deliveredTransferId) {
    const canSendMore = uploader.hasChecklist
      ? uploader.slots.some(
          (s) =>
            s.status !== "approved" &&
            (uploader.acceptsNewSubmissions ||
              s.status === "replacement_requested"),
        )
      : uploader.acceptsNewSubmissions;
    return (
      <PublicDropboxDeliveredCard
        dropboxTitle={activeDropbox.title}
        deliveredTransferId={uploader.deliveredTransferId}
        isQuorum={uploader.isQuorum}
        quorumThreshold={activeDropbox.quorumThreshold}
        recipientsCount={activeDropbox.recipients?.length}
        lastDeliveredSlotLabel={uploader.lastDeliveredSlotLabel}
        deliveredItems={uploader.deliveredItems}
        hasChecklist={uploader.hasChecklist}
        canSendMore={canSendMore}
        onReset={uploader.resetDeliveredState}
      />
    );
  }

  const formattedExtList = uploader.acceptedSlotExtensions
    .map((e) => `.${e}`)
    .join(", ");
  const mismatchedNames = uploader.extensionCheck.mismatched
    .map((f) => f.name)
    .join(", ");

  const captureTargetLabel = uploader.captureTargetSlotId
    ? uploader.slots.find((s) => s.id === uploader.captureTargetSlotId)?.label
    : undefined;

  const submitLabel = uploader.hasChecklist
    ? uploader.stagedSlots.length === 1
      ? formatRecipientMessage(d.submitForSlot, {
          label: uploader.stagedSlots[0]!.label,
        })
      : uploader.stagedSlots.length > 1
        ? `Send ${uploader.stagedSlots.length} documents (${uploader.totalStagedFileCount} files)`
        : "Attach files above to send"
    : d.submitGeneral;

  const submitDisabled = uploader.hasChecklist
    ? uploader.isUploading ||
      uploader.stagedSlots.length === 0 ||
      uploader.blockedByAnyExtensionMismatch ||
      uploader.blockedByPartialPolicy
    : uploader.selectedFiles.length === 0 ||
      uploader.isUploading ||
      uploader.blockedByExtensionMismatch;

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      <form
        onSubmit={(e) => void uploader.handleSubmit(e)}
        className="space-y-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent" size="sm" dot>
                {d.headerBadge}
              </Badge>
              {uploader.isQuorum ? (
                <Badge variant="accent" size="sm">
                  {formatRecipientMessage(d.quorumBadge, {
                    threshold: activeDropbox.quorumThreshold ?? "?",
                    count: activeDropbox.recipients?.length ?? "?",
                  })}
                </Badge>
              ) : activeDropbox.isTeam && activeDropbox.recipients ? (
                <Badge variant="neutral" size="sm">
                  {formatRecipientMessage(
                    activeDropbox.recipients.length === 1
                      ? d.teamSharedSingle
                      : d.teamSharedPlural,
                    { count: activeDropbox.recipients.length },
                  )}
                </Badge>
              ) : null}
            </div>

            <h1 className="mt-3 font-display text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
              {activeDropbox.title}
            </h1>

            <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
              {d.introBeforeLimit}{" "}
              <span className="font-medium text-fg">
                {formatBytes(activeDropbox.maxSizeBytes)}
              </span>
              {d.introAfterLimit}
            </p>
          </div>

          <div className="hidden sm:inline-flex">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => uploader.openQrForSlot()}
            >
              {t.common.scanWithPhone}
            </Button>
          </div>
        </div>

        {/* Step 1: Shared questions (filled out ONCE for all documents) */}
        {uploader.intakeFields.length > 0 && (
          <div className="space-y-4 rounded-xl border border-border bg-canvas p-4">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-fg-secondary">
                {d.intakeHeading}
              </p>
              {uploader.hasChecklist && (
                <p className="text-[11px] text-muted">
                  Fill this out once — it applies to every document you send below.
                </p>
              )}
            </div>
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

        {/* Step 2: Inline single-pass checklist OR standard single dropzone */}
        {uploader.hasChecklist ? (
          <PublicDropboxChecklistSection
            slots={uploader.slots}
            filesBySlotId={uploader.filesBySlotId}
            slotExtensionChecks={uploader.slotExtensionChecks}
            formatOverrideBySlotId={uploader.formatOverrideBySlotId}
            submittedOrApprovedCount={uploader.submittedOrApprovedCount}
            approvedSlotCount={uploader.approvedSlotCount}
            acceptsNewSubmissions={uploader.acceptsNewSubmissions}
            isUploading={uploader.isUploading}
            onAddFiles={(slotId, incoming) =>
              uploader.appendFilesForSlot(slotId, incoming)
            }
            onRemoveFile={(slotId, fileIndex) =>
              uploader.removeFileFromSlot(slotId, fileIndex)
            }
            onClearSlotFiles={(slotId) => uploader.setFilesForSlot(slotId, [])}
            onSetFormatOverride={(slotId, allow) =>
              uploader.setFormatOverrideForSlot(slotId, allow)
            }
            onOpenCaptureForSlot={(slotId) =>
              uploader.openCaptureForSlot(slotId)
            }
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg-secondary">
                {d.selectFilesToEncrypt}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={uploader.isUploading}
                onClick={() => uploader.openCaptureForSlot(null)}
              >
                {t.common.takePhotoScan}
              </Button>
            </div>

            <div className="space-y-2 sm:hidden">
              <p className="text-xs text-muted">
                {t.common.mobileQuickUploadHint}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={uploader.isUploading}
                  onClick={() => mobileCameraInputRef.current?.click()}
                >
                  {t.common.takePhotoCamera}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={uploader.isUploading}
                  onClick={() => mobileLibraryInputRef.current?.click()}
                >
                  {t.common.choosePhotosOrFiles}
                </Button>
              </div>
              <input
                ref={mobileCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                aria-label={t.common.takePhotoCamera}
                className="hidden"
                disabled={uploader.isUploading}
                onChange={handleDirectFileAppend}
              />
              <input
                ref={mobileLibraryInputRef}
                type="file"
                multiple
                accept={
                  uploader.acceptAttribute || "image/*,application/pdf,*/*"
                }
                aria-label={t.common.choosePhotosOrFiles}
                className="hidden"
                disabled={uploader.isUploading}
                onChange={handleDirectFileAppend}
              />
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
              caption={d.dropzoneCaption}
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
                        ? formatRecipientMessage(d.strictMismatchError, {
                            extensions: formattedExtList,
                            files: mismatchedNames,
                          })
                        : formatRecipientMessage(d.softMismatchWarning, {
                            extensions: formattedExtList,
                            label: uploader.selectedSlot.label,
                            files: mismatchedNames,
                          })}
                    </p>
                    {!uploader.selectedSlot.strictExtensions && (
                      <Checkbox
                        id="dropbox-format-override"
                        label={d.overrideFormatMismatch}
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
        )}

        {uploader.hasChecklist &&
          uploader.missingRequiredSlots.length > 0 &&
          !uploader.allowPartialSubmission && (
            <AlertBanner variant="warning">
              This request requires all mandatory documents to be attached
              before sending. Still needed:{" "}
              <span className="font-semibold">
                {uploader.missingRequiredSlots.map((s) => s.label).join(", ")}
              </span>
              .
            </AlertBanner>
          )}

        {uploader.hasChecklist &&
          uploader.allowPartialSubmission &&
          uploader.stagedSlots.length > 0 &&
          uploader.missingRequiredSlots.length > 0 && (
            <p className="rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-xs text-fg-secondary">
              {uploader.missingRequiredSlots.length} required{" "}
              {uploader.missingRequiredSlots.length === 1
                ? "document is"
                : "documents are"}{" "}
              not attached yet — you can send what you have now and come back to
              this same link later.
            </p>
          )}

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
                  {t.common.retryRemainingChunks}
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
            <span>{d.autoDeleteNotice}</span>
          </span>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={uploader.isUploading}
            loadingLabel={d.encryptingUploading}
            disabled={submitDisabled}
            className="w-full sm:w-auto"
          >
            {submitLabel}
          </Button>
        </div>

        <SecurityDetailsDisclosure
          title={t.common.howProtected}
          summaryHint={t.common.technicalDetails}
          items={[
            { label: t.common.uploadPortalId, value: activeDropbox.id, mono: true },
            {
              label: t.common.encryption,
              value: uploader.isQuorum
                ? formatRecipientMessage(d.encryptionQuorum, {
                    threshold: activeDropbox.quorumThreshold ?? "?",
                    count: activeDropbox.recipients?.length ?? "?",
                  })
                : d.encryptionStandard,
            },
          ]}
        />
      </form>

      <PhoneScanQrModal
        isOpen={uploader.qrModalTarget !== null}
        onClose={() => uploader.setQrModalTarget(null)}
        title={uploader.qrModalTarget?.title ?? d.qrDefaultTitle}
        description={
          uploader.qrModalTarget?.description ?? d.qrDefaultDescription
        }
        targetUrl={uploader.qrModalTarget?.url ?? ""}
      />

      <DocumentCaptureModal
        isOpen={uploader.showCaptureModal}
        onClose={() => uploader.setShowCaptureModal(false)}
        maxBytes={activeDropbox.maxSizeBytes}
        title={
          captureTargetLabel
            ? formatRecipientMessage(d.captureForSlotTitle, {
                label: captureTargetLabel,
              })
            : d.captureGeneralTitle
        }
        onConfirmFiles={(capturedFiles) => {
          appendCapturedOrPickedFiles(capturedFiles);
        }}
      />
    </Card>
  );
}
