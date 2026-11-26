"use client";

import { useState } from "react";
import { DocumentCaptureModal } from "@/components/shared/DocumentCaptureModal";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { PhoneScanQrModal } from "@/components/shared/PhoneScanQrModal";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CheckCircleIcon,
  Input,
  ProgressBar,
  ShieldIcon,
  Textarea,
} from "@/components/ui";
import {
  buildBundleManifest,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  decodeBase64Url,
  deriveTransferKeys,
  encodeBase64Url,
  encryptMetadata,
  fromBlob,
  fromBlobs,
  generateMasterTransferKey,
  type IntakeResponseEntry,
  MAX_INTAKE_VALUE_CHARS,
  type TransferMetadata,
  wrapMtkForRecipient,
  wrapMtkForRecipients,
  wrapQuorumSharesForRecipients,
} from "@/lib/crypto";
import type {
  ChecklistSlotStatus,
  DropboxChecklistSlotPublic,
  DropboxIntakeField,
} from "@/lib/dropboxes/validation";
import { buildPowHeaders } from "@/lib/security/pow-client";
import { formatBytes } from "@/lib/transfers/format";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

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

interface UploadProgress {
  completedChunks: number;
  totalChunks: number;
  label: string;
  indeterminate?: boolean;
}

interface PublicDropboxUploaderProps {
  dropbox: PublicDropboxInfo | null;
  initialSlotKey?: string | null;
}

const PUBLIC_SLOT_BADGE: Record<
  ChecklistSlotStatus,
  { variant: "neutral" | "info" | "success" | "warning"; label: string }
> = {
  pending: { variant: "neutral", label: "Needed" },
  submitted: { variant: "info", label: "Uploaded" },
  approved: { variant: "success", label: "Approved" },
  replacement_requested: { variant: "warning", label: "Replacement requested" },
};

export function PublicDropboxUploader({
  dropbox,
  initialSlotKey = null,
}: PublicDropboxUploaderProps) {
  const initialSlots = dropbox?.checklistSlots ?? [];
  const matchedInitSlot = initialSlotKey
    ? initialSlots.find((s) => s.slotKey === initialSlotKey) ?? null
    : null;
  const defaultSlot =
    matchedInitSlot && matchedInitSlot.status !== "approved"
      ? matchedInitSlot
      : (initialSlots.find((s) => s.status !== "approved") ?? null);

  const [slots, setSlots] = useState<DropboxChecklistSlotPublic[]>(initialSlots);
  const [acceptsNewSubmissions, setAcceptsNewSubmissions] = useState<boolean>(
    dropbox?.acceptsNewSubmissions ?? true,
  );
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(
    defaultSlot?.id ?? null,
  );
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [intakeValues, setIntakeValues] = useState<Record<string, string>>({});
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deliveredTransferId, setDeliveredTransferId] = useState<string | null>(
    null,
  );
  const [lastDeliveredSlotLabel, setLastDeliveredSlotLabel] = useState<
    string | null
  >(null);
  const [qrModalTarget, setQrModalTarget] = useState<{
    title: string;
    description: string;
    url: string;
  } | null>(null);
  const [showCaptureModal, setShowCaptureModal] = useState(false);

  if (!dropbox) {
    return (
      <Card padding="lg">
        <Badge variant="neutral" size="sm">
          Dropbox Unavailable
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          No longer accepting submissions
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          This dropbox is no longer available. It may have expired, reached its
          submission limit, or been closed by the sender.
        </p>
      </Card>
    );
  }

  const activeDropbox = dropbox;
  const intakeFields = activeDropbox.intakeSchema ?? [];
  const hasChecklist = slots.length > 0;
  const selectedSlot = selectedSlotId
    ? slots.find((s) => s.id === selectedSlotId) ?? null
    : null;
  const totalSelectedBytes = selectedFiles.reduce((sum, f) => sum + f.size, 0);
  const isQuorum =
    Boolean(activeDropbox.isTeam) &&
    activeDropbox.quorumThreshold !== null &&
    activeDropbox.quorumThreshold !== undefined &&
    activeDropbox.quorumThreshold >= 2;

  function openQrForSlot(slotKey?: string, slotLabel?: string) {
    if (typeof window === "undefined") return;
    const baseUrl = `${window.location.origin}/u/${activeDropbox.id}`;
    const url = slotKey ? `${baseUrl}?slot=${encodeURIComponent(slotKey)}` : baseUrl;
    setQrModalTarget({
      title: slotLabel ? `Scan to upload "${slotLabel}"` : "Scan with your phone",
      description: slotLabel
        ? "Scan this QR code with your phone camera to open this exact document slot and capture pages directly."
        : "Scan this QR code with your phone camera to upload documents securely from mobile.",
      url,
    });
  }

  async function refreshPublicChecklist() {
    const res = await fetch(`/api/dropboxes/${activeDropbox.id}/public`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const json = (await res.json().catch(() => null)) as {
      accepts_new_submissions?: boolean;
      checklist_slots?: {
        id: string;
        slot_key: string;
        label: string;
        description: string | null;
        required: boolean;
        sort_order: number;
        status: ChecklistSlotStatus;
        review_note: string | null;
      }[];
    } | null;
    if (!json?.checklist_slots) return;
    const mapped: DropboxChecklistSlotPublic[] = json.checklist_slots.map((s) => ({
      id: s.id,
      slotKey: s.slot_key,
      label: s.label,
      description: s.description,
      required: s.required,
      sortOrder: s.sort_order,
      status: s.status,
      reviewNote: s.review_note,
    }));
    setSlots(mapped);
    if (typeof json.accepts_new_submissions === "boolean") {
      setAcceptsNewSubmissions(json.accepts_new_submissions);
    }
    const nextPending =
      mapped.find((s) => s.status === "replacement_requested" || s.status === "pending") ??
      mapped.find((s) => s.status !== "approved") ??
      null;
    setSelectedSlotId(nextPending?.id ?? null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedFiles.length === 0 || isUploading) return;
    if (hasChecklist && !selectedSlot) {
      setErrorMessage("Select an unapproved document checklist slot first.");
      return;
    }

    const intakeResponses: IntakeResponseEntry[] = [];
    for (const field of intakeFields) {
      const value = (intakeValues[field.key] ?? "").trim();
      if (field.required && value.length === 0) {
        setErrorMessage(`Required field "${field.label}" cannot be empty.`);
        return;
      }
      if (value.length > 0) {
        intakeResponses.push({
          key: field.key,
          label: field.label,
          value,
        });
      }
    }

    setIsUploading(true);
    setErrorMessage(null);

    const metadata: TransferMetadata =
      selectedFiles.length === 1
        ? {
            version: 1,
            kind: "file",
            filename: selectedFiles[0]!.name,
            mimeType: selectedFiles[0]!.type || "application/octet-stream",
            originalSizeBytes: selectedFiles[0]!.size,
            chunkCount: calculateChunkCount(selectedFiles[0]!.size),
            chunkSizeBytes: CHUNK_SIZE_BYTES,
            ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
          }
        : {
            ...buildBundleManifest(selectedFiles, CHUNK_SIZE_BYTES),
            ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
          };
    const chunkCount = metadata.chunkCount;

    setProgress({
      completedChunks: 0,
      totalChunks: chunkCount,
      label: "Solving browser Proof-of-Work challenge off main thread...",
      indeterminate: true,
    });

    const mtk = generateMasterTransferKey();
    try {
      const powHeaders = await buildPowHeaders("dropbox_init");

      setProgress({
        completedChunks: 0,
        totalChunks: chunkCount,
        label: "Initializing encrypted upload slot...",
        indeterminate: true,
      });

      const initRes = await fetch(`/api/dropboxes/${activeDropbox.id}/init`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...powHeaders,
        },
        body: JSON.stringify({
          chunk_count: chunkCount,
          total_size_bytes: totalSelectedBytes,
          ...(selectedSlot ? { checklist_slot_id: selectedSlot.id } : {}),
        }),
      });

      if (!initRes.ok) {
        const err = (await initRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? "Unable to initialize inbound dropbox upload.",
        );
      }

      const initData = (await initRes.json()) as {
        transfer_uuid: string;
        upload_urls: string[];
        quorum_threshold?: number | null;
        owner_key_version?: number | null;
        recipients?: {
          user_id: string;
          public_key: string;
          key_version?: number;
        }[];
      };

      if (initData.upload_urls.length !== chunkCount) {
        throw new Error("Server returned an unexpected upload URL count.");
      }

      const transferKeysPromise = deriveTransferKeys(mtk, initData.transfer_uuid);
      const effectiveQuorumThreshold =
        initData.quorum_threshold ?? activeDropbox.quorumThreshold ?? null;

      let personalWrap: Awaited<ReturnType<typeof wrapMtkForRecipient>> | null =
        null;
      let teamEnvelopes:
        | Awaited<ReturnType<typeof wrapMtkForRecipients>>
        | null = null;
      let quorumEnvelopes:
        | Awaited<ReturnType<typeof wrapQuorumSharesForRecipients>>
        | null = null;

      if (activeDropbox.isTeam) {
        const recipients =
          initData.recipients && initData.recipients.length > 0
            ? initData.recipients.map((r) => ({
                userId: r.user_id,
                publicKey: decodeBase64Url(r.public_key),
                ...(r.key_version !== undefined
                  ? { keyVersion: r.key_version }
                  : {}),
              }))
            : (activeDropbox.recipients ?? []).map((r) => ({
                userId: r.userId,
                publicKey: decodeBase64Url(r.publicKey),
                ...(r.keyVersion !== undefined
                  ? { keyVersion: r.keyVersion }
                  : {}),
              }));
        if (effectiveQuorumThreshold !== null && effectiveQuorumThreshold >= 2) {
          quorumEnvelopes = await wrapQuorumSharesForRecipients(
            mtk,
            recipients,
            effectiveQuorumThreshold,
            initData.transfer_uuid,
          );
        } else {
          teamEnvelopes = await wrapMtkForRecipients(
            mtk,
            recipients,
            initData.transfer_uuid,
          );
        }
      } else {
        if (!activeDropbox.ownerPublicKey) {
          throw new Error("Dropbox owner public key is missing.");
        }
        personalWrap = await wrapMtkForRecipient(
          mtk,
          decodeBase64Url(activeDropbox.ownerPublicKey),
          initData.transfer_uuid,
        );
      }

      const transferKeys = await transferKeysPromise;

      const encryptedMetadata = await encryptMetadata(
        metadata,
        transferKeys.metadataKey,
        initData.transfer_uuid,
      );

      const payloadSource =
        selectedFiles.length === 1
          ? fromBlob(selectedFiles[0]!)
          : fromBlobs(selectedFiles);

      setProgress({
        completedChunks: 0,
        totalChunks: chunkCount,
        label: `Encrypting & uploading chunks (0/${chunkCount})...`,
      });

      await uploadEncryptedChunksParallel({
        source: payloadSource,
        payloadKey: transferKeys.payloadKey,
        transferUuid: initData.transfer_uuid,
        chunkCount,
        uploadUrls: initData.upload_urls,
        onProgress: ({ completedChunks, totalChunks }) => {
          setProgress({
            completedChunks,
            totalChunks,
            label: `Encrypting & uploading chunks (${completedChunks}/${totalChunks})...`,
          });
        },
      });

      const resolvedOwnerKeyVersion =
        initData.owner_key_version ?? activeDropbox.ownerKeyVersion ?? undefined;

      const completeRes = await fetch(
        `/api/dropboxes/${activeDropbox.id}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transfer_uuid: initData.transfer_uuid,
            ...(quorumEnvelopes
              ? {
                  recipient_envelopes: quorumEnvelopes.map((env) => ({
                    user_id: env.userId,
                    share_index: env.shareIndex,
                    ...(env.keyVersion !== undefined
                      ? { recipient_key_version: env.keyVersion }
                      : {}),
                    ephemeral_public_key: encodeBase64Url(
                      env.ephemeralPublicKey,
                    ),
                    wrapped_mtk: encodeBase64Url(env.wrappedShare),
                  })),
                }
              : teamEnvelopes
                ? {
                    recipient_envelopes: teamEnvelopes.map((env) => ({
                      user_id: env.userId,
                      ...(env.keyVersion !== undefined
                        ? { recipient_key_version: env.keyVersion }
                        : {}),
                      ephemeral_public_key: encodeBase64Url(
                        env.ephemeralPublicKey,
                      ),
                      wrapped_mtk: encodeBase64Url(env.wrappedMtk),
                    })),
                  }
                : {
                    ephemeral_public_key: encodeBase64Url(
                      personalWrap!.ephemeralPublicKey,
                    ),
                    wrapped_mtk: encodeBase64Url(personalWrap!.wrappedMtk),
                    ...(resolvedOwnerKeyVersion !== undefined
                      ? { recipient_key_version: resolvedOwnerKeyVersion }
                      : {}),
                  }),
            encrypted_metadata: encodeBase64Url(encryptedMetadata),
          }),
        },
      );

      if (!completeRes.ok) {
        const err = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to finalize encrypted delivery.");
      }

      setLastDeliveredSlotLabel(selectedSlot?.label ?? null);
      setDeliveredTransferId(initData.transfer_uuid);
      setSelectedFiles([]);
      setIntakeValues({});
      setProgress(null);
      if (hasChecklist) {
        await refreshPublicChecklist().catch(() => undefined);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unexpected encryption or upload error.",
      );
      setProgress(null);
    } finally {
      mtk.fill(0);
      setIsUploading(false);
    }
  }

  if (deliveredTransferId) {
    return (
      <Card variant="accent" padding="lg">
        <div className="flex items-center gap-2">
          <Badge variant="accent" size="sm" dot>
            {isQuorum
              ? `Team approval required (${activeDropbox.quorumThreshold} of ${activeDropbox.recipients?.length ?? "?"})`
              : "Uploaded privately"}
          </Badge>
        </div>
        <div className="mt-3 flex items-center gap-2.5">
          <CheckCircleIcon className="h-5 w-5 shrink-0 text-accent" />
          <h1 className="text-xl font-semibold text-fg sm:text-2xl">
            Files encrypted &amp; delivered
          </h1>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          Your files were protected directly in your browser before upload. Only
          the authorized recipient{isQuorum ? "s (once approved)" : ""} can open
          them.
        </p>

        <dl className="mt-6 grid gap-3 rounded-xl border border-border bg-surface-subtle p-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-medium text-muted">Upload request</dt>
            <dd className="mt-1 font-medium text-fg">{activeDropbox.title}</dd>
          </div>
          <div>
            <dt className="font-medium text-muted">Delivery reference</dt>
            <dd className="mt-1 font-mono break-all text-fg">
              {deliveredTransferId}
            </dd>
          </div>
          {lastDeliveredSlotLabel && (
            <div className="sm:col-span-2">
              <dt className="font-medium text-muted">Checklist item</dt>
              <dd className="mt-1 font-medium text-fg">
                {lastDeliveredSlotLabel} (Uploaded)
              </dd>
            </div>
          )}
        </dl>

        <div className="mt-6 border-t border-border pt-5">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => {
              setDeliveredTransferId(null);
              setLastDeliveredSlotLabel(null);
            }}
          >
            {hasChecklist ? "Return to document checklist" : "Send Another File"}
          </Button>
        </div>
      </Card>
    );
  }

  const submittedOrApprovedCount = slots.filter(
    (s) => s.status === "submitted" || s.status === "approved",
  ).length;
  const approvedSlotCount = slots.filter((s) => s.status === "approved").length;

  return (
    <Card padding="lg">
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent" size="sm" dot>
                Private upload request
              </Badge>
              {isQuorum ? (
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
            onClick={() => openQrForSlot()}
          >
            Scan with phone
          </Button>
        </div>

        {hasChecklist && (
          <div className="space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-fg">
                  Requested documents checklist
                </h2>
                <p className="text-xs text-muted">
                  {submittedOrApprovedCount} of {slots.length} uploaded ·{" "}
                  {approvedSlotCount} of {slots.length} approved
                </p>
              </div>
              {selectedSlot && (
                <Badge variant="accent" size="sm">
                  Selected: {selectedSlot.label}
                </Badge>
              )}
            </div>

            <div className="space-y-2">
              {slots.map((slot) => {
                const badge = PUBLIC_SLOT_BADGE[slot.status];
                const isSelected = selectedSlotId === slot.id;
                const canSelect =
                  slot.status !== "approved" &&
                  (acceptsNewSubmissions || slot.status === "replacement_requested");

                return (
                  <div
                    key={slot.id}
                    className={`rounded-xl border p-3.5 transition-colors ${
                      isSelected
                        ? "border-accent bg-surface shadow-xs"
                        : "border-border bg-surface/80"
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-fg">
                            {slot.label}
                          </span>
                          <Badge size="sm" variant={badge.variant} dot>
                            {badge.label}
                          </Badge>
                          <Badge size="sm" variant="neutral">
                            {slot.required ? "Required" : "Optional"}
                          </Badge>
                        </div>
                        {slot.description && (
                          <p className="text-xs text-fg-secondary">
                            {slot.description}
                          </p>
                        )}
                        {slot.status === "replacement_requested" &&
                          slot.reviewNote && (
                            <AlertBanner variant="warning" className="mt-2">
                              Staff note: {slot.reviewNote}
                            </AlertBanner>
                          )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant={isSelected ? "primary" : "secondary"}
                          size="sm"
                          disabled={!canSelect || isUploading}
                          onClick={() => {
                            setSelectedSlotId(slot.id);
                            setErrorMessage(null);
                          }}
                        >
                          {slot.status === "approved"
                            ? "Approved"
                            : isSelected
                              ? "Selected for upload"
                              : slot.status === "replacement_requested"
                                ? "Upload replacement"
                                : "Select slot"}
                        </Button>
                        {canSelect && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isUploading}
                              onClick={() => {
                                setSelectedSlotId(slot.id);
                                setShowCaptureModal(true);
                              }}
                            >
                              Take photo
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isUploading}
                              onClick={() =>
                                openQrForSlot(slot.slotKey, slot.label)
                              }
                            >
                              Phone QR
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {intakeFields.length > 0 && (
          <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4">
            <p className="text-xs font-semibold text-fg-secondary">
              Questions from the sender (protected end-to-end)
            </p>
            {intakeFields.map((field) => {
              const inputId = `intake-${field.key}`;
              const val = intakeValues[field.key] ?? "";
              if (field.kind === "textarea") {
                return (
                  <Textarea
                    key={field.key}
                    id={inputId}
                    label={field.label}
                    required={field.required}
                    rows={3}
                    maxLength={MAX_INTAKE_VALUE_CHARS}
                    disabled={isUploading}
                    value={val}
                    onChange={(e) =>
                      setIntakeValues((prev) => ({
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
                  disabled={isUploading}
                  value={val}
                  onChange={(e) =>
                    setIntakeValues((prev) => ({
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
              {selectedSlot
                ? `Files for "${selectedSlot.label}"`
                : "Select or scan files to encrypt"}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isUploading || (hasChecklist && !selectedSlot)}
              onClick={() => setShowCaptureModal(true)}
            >
              Take photo / scan pages
            </Button>
          </div>

          <MultiFileDropzone
            inputId="dropbox-file-input"
            files={selectedFiles}
            maxTotalBytes={activeDropbox.maxSizeBytes}
            disabled={isUploading}
            onChange={(nextFiles) => {
              setSelectedFiles(nextFiles);
              setErrorMessage(null);
            }}
            onValidationError={(msg) => setErrorMessage(msg)}
            caption="Encrypted in 5 MiB chunks directly in browser RAM (single file or up to 50 bundled files)"
          />
        </div>

        {progress && (
          <div
            className="rounded-md border border-border bg-surface-subtle p-4"
            aria-live="polite"
          >
            <ProgressBar
              label={progress.label}
              value={progress.completedChunks}
              max={Math.max(1, progress.totalChunks)}
              indeterminate={progress.indeterminate}
            />
          </div>
        )}

        {errorMessage && (
          <AlertBanner variant="danger">{errorMessage}</AlertBanner>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <ShieldIcon className="h-3.5 w-3.5 text-accent" />
            <span>Files auto-delete 24h after receipt</span>
          </span>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={isUploading}
            loadingLabel="Encrypting & uploading..."
            disabled={
              selectedFiles.length === 0 ||
              isUploading ||
              (hasChecklist && !selectedSlot)
            }
          >
            {selectedSlot
              ? `Send files for "${selectedSlot.label}"`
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
              value: isQuorum
                ? `X25519 + ${activeDropbox.quorumThreshold}-of-${activeDropbox.recipients?.length ?? "?"} team approval threshold`
                : "End-to-end X25519 + AES-256-GCM (5 MiB chunks)",
            },
          ]}
        />
      </form>

      <PhoneScanQrModal
        isOpen={qrModalTarget !== null}
        onClose={() => setQrModalTarget(null)}
        title={qrModalTarget?.title ?? "Scan with phone"}
        description={
          qrModalTarget?.description ??
          "Scan this QR code with your phone camera."
        }
        targetUrl={qrModalTarget?.url ?? ""}
      />

      <DocumentCaptureModal
        isOpen={showCaptureModal}
        onClose={() => setShowCaptureModal(false)}
        maxBytes={activeDropbox.maxSizeBytes}
        title={
          selectedSlot
            ? `Capture pages for "${selectedSlot.label}"`
            : "Scan or photograph document pages"
        }
        onConfirmFiles={(capturedFiles) => {
          setSelectedFiles((prev) => [...prev, ...capturedFiles].slice(0, 50));
          setErrorMessage(null);
        }}
      />
    </Card>
  );
}
