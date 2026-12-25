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
              onClick={() =>
                uploader.openQrForSlot(
                  uploader.selectedSlot?.slotKey,
                  uploader.selectedSlot?.label,
                )
              }
            >
              {t.common.scanWithPhone}
            </Button>
          </div>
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
          />
        )}

        {uploader.intakeFields.length > 0 && (
          <div className="space-y-4 rounded-xl border border-border bg-canvas p-4">
            <p className="text-xs font-semibold text-fg-secondary">
              {d.intakeHeading}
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
                ? formatRecipientMessage(d.filesForSlot, {
                    label: uploader.selectedSlot.label,
                  })
                : d.selectFilesToEncrypt}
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
                disabled={
                  uploader.isUploading ||
                  (uploader.hasChecklist && !uploader.selectedSlot)
                }
                onClick={() => mobileCameraInputRef.current?.click()}
              >
                {t.common.takePhotoCamera}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={
                  uploader.isUploading ||
                  (uploader.hasChecklist && !uploader.selectedSlot)
                }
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
              disabled={
                uploader.isUploading ||
                (uploader.hasChecklist && !uploader.selectedSlot)
              }
              onChange={handleDirectFileAppend}
            />
            <input
              ref={mobileLibraryInputRef}
              type="file"
              multiple
              accept={uploader.acceptAttribute || "image/*,application/pdf,*/*"}
              aria-label={t.common.choosePhotosOrFiles}
              className="hidden"
              disabled={
                uploader.isUploading ||
                (uploader.hasChecklist && !uploader.selectedSlot)
              }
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
            disabled={
              uploader.selectedFiles.length === 0 ||
              uploader.isUploading ||
              (uploader.hasChecklist && !uploader.selectedSlot) ||
              uploader.blockedByExtensionMismatch
            }
            className="w-full sm:w-auto"
          >
            {uploader.selectedSlot
              ? formatRecipientMessage(d.submitForSlot, {
                  label: uploader.selectedSlot.label,
                })
              : d.submitGeneral}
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
          uploader.selectedSlot
            ? formatRecipientMessage(d.captureForSlotTitle, {
                label: uploader.selectedSlot.label,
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
