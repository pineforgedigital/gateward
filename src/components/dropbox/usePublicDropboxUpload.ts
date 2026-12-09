"use client";

import { useEffect, useRef, useState } from "react";
import type { PublicDropboxInfo } from "@/components/dropbox/PublicDropboxUploader";
import {
  buildBundleManifest,
  calculateChunkCount,
  type ChunkByteSource,
  CHUNK_SIZE_BYTES,
  decodeBase64Url,
  deriveTransferKeys,
  encodeBase64Url,
  encryptMetadata,
  fromBlob,
  fromBlobs,
  generateMasterTransferKey,
  type IntakeResponseEntry,
  type TransferMetadata,
  wrapMtkForRecipient,
  wrapMtkForRecipients,
  wrapQuorumSharesForRecipients,
} from "@/lib/crypto";
import type {
  ChecklistSlotStatus,
  DropboxChecklistSlotPublic,
} from "@/lib/dropboxes/validation";
import {
  checkFilesAgainstSlotExtensions,
  formatAcceptAttribute,
} from "@/lib/dropboxes/format-hints";
import { buildPowHeaders } from "@/lib/security/pow-client";
import {
  TransferCancelledError,
  TransferController,
  type TransferTelemetrySnapshot,
} from "@/lib/transfers/resilient-transfer";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

export interface UploadProgress {
  completedChunks: number;
  totalChunks: number;
  label: string;
  indeterminate?: boolean;
}

interface UsePublicDropboxUploadParams {
  dropbox: PublicDropboxInfo | null;
  initialSlotKey: string | null;
}

export function usePublicDropboxUpload({
  dropbox,
  initialSlotKey,
}: UsePublicDropboxUploadParams) {
  const initialSlots = dropbox?.checklistSlots ?? [];
  const initialAcceptsNew = dropbox?.acceptsNewSubmissions ?? true;
  const isSlotOpenForSubmission = (slot: DropboxChecklistSlotPublic, allowsNew: boolean) =>
    slot.status !== "approved" && (allowsNew || slot.status === "replacement_requested");
  const matchedInitSlot = initialSlotKey
    ? initialSlots.find((s) => s.slotKey === initialSlotKey) ?? null
    : null;
  const defaultSlot =
    matchedInitSlot && isSlotOpenForSubmission(matchedInitSlot, initialAcceptsNew)
      ? matchedInitSlot
      : (initialSlots.find((s) => isSlotOpenForSubmission(s, initialAcceptsNew)) ?? null);

  const [slots, setSlots] = useState<DropboxChecklistSlotPublic[]>(initialSlots);
  const [acceptsNewSubmissions, setAcceptsNewSubmissions] = useState<boolean>(
    initialAcceptsNew,
  );
  const [selectedSlotId, setSelectedSlotIdState] = useState<string | null>(
    defaultSlot?.id ?? null,
  );
  const [selectedFiles, setSelectedFilesState] = useState<File[]>([]);
  const [intakeValues, setIntakeValues] = useState<Record<string, string>>({});
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [telemetry, setTelemetry] = useState<TransferTelemetrySnapshot | null>(
    null,
  );
  const [canRetryRemaining, setCanRetryRemaining] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const uploadControllerRef = useRef<TransferController | null>(null);
  const pendingDropboxResumeRef = useRef<{
    dropboxId: string;
    transferUuid: string;
    payloadSource: ChunkByteSource;
    payloadKey: CryptoKey;
    chunkCount: number;
    uploadUrls: string[];
    completedIndices: Set<number>;
    completeBody: string;
    slotLabel: string | null;
  } | null>(null);

  useEffect(() => {
    const clearPending = () => {
      if (uploadControllerRef.current) {
        uploadControllerRef.current.cancel();
        uploadControllerRef.current.dispose();
        uploadControllerRef.current = null;
      }
      pendingDropboxResumeRef.current = null;
    };
    window.addEventListener("pagehide", clearPending);
    return () => {
      window.removeEventListener("pagehide", clearPending);
      clearPending();
    };
  }, []);

  function resetResumeState() {
    pendingDropboxResumeRef.current = null;
    setCanRetryRemaining(false);
  }

  function setSelectedSlotId(nextSlotId: string | null) {
    resetResumeState();
    setSelectedSlotIdState(nextSlotId);
  }

  function setSelectedFiles(
    next: File[] | ((prev: File[]) => File[]),
  ) {
    resetResumeState();
    setSelectedFilesState(next);
  }

  function handlePauseUpload() {
    uploadControllerRef.current?.pause();
  }

  function handleResumeUpload() {
    uploadControllerRef.current?.resume();
  }

  function handleCancelUpload() {
    uploadControllerRef.current?.cancel();
  }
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
  const [allowFormatMismatchOverride, setAllowFormatMismatchOverride] =
    useState(false);

  const intakeFields = dropbox?.intakeSchema ?? [];
  const hasChecklist = slots.length > 0;
  const selectedSlot = selectedSlotId
    ? slots.find((s) => s.id === selectedSlotId) ?? null
    : null;
  const acceptedSlotExtensions = selectedSlot?.acceptedExtensions ?? [];
  const extensionCheck = checkFilesAgainstSlotExtensions(
    selectedFiles,
    acceptedSlotExtensions,
  );
  const acceptAttribute = formatAcceptAttribute(acceptedSlotExtensions);
  const blockedByExtensionMismatch =
    !extensionCheck.allMatch &&
    (Boolean(selectedSlot?.strictExtensions) || !allowFormatMismatchOverride);
  const totalSelectedBytes = selectedFiles.reduce((sum, f) => sum + f.size, 0);
  const isQuorum = Boolean(
    dropbox &&
      dropbox.isTeam &&
      dropbox.quorumThreshold !== null &&
      dropbox.quorumThreshold !== undefined &&
      dropbox.quorumThreshold >= 2,
  );
  const submittedOrApprovedCount = slots.filter(
    (s) => s.status === "submitted" || s.status === "approved",
  ).length;
  const approvedSlotCount = slots.filter((s) => s.status === "approved").length;

  function openQrForSlot(slotKey?: string, slotLabel?: string) {
    if (!dropbox || typeof window === "undefined") return;
    const baseUrl = `${window.location.origin}/u/${dropbox.id}`;
    const url = slotKey ? `${baseUrl}?slot=${encodeURIComponent(slotKey)}` : baseUrl;
    setQrModalTarget({
      title: slotLabel ? `Scan to upload "${slotLabel}"` : "Scan with your phone",
      description: slotLabel
        ? "Scan this QR code with your phone camera to open this exact document slot and capture pages directly."
        : "Scan this QR code with your phone camera to upload documents securely from mobile.",
      url,
    });
  }

  async function refreshPublicChecklist(dropboxId: string) {
    const res = await fetch(`/api/dropboxes/${dropboxId}/public`, {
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
        instructions?: string | null;
        accepted_extensions?: string[];
        strict_extensions?: boolean;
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
      instructions: s.instructions ?? null,
      acceptedExtensions: s.accepted_extensions ?? [],
      strictExtensions: Boolean(s.strict_extensions),
      required: s.required,
      sortOrder: s.sort_order,
      status: s.status,
      reviewNote: s.review_note,
    }));
    setSlots(mapped);
    const nextAcceptsNew =
      typeof json.accepts_new_submissions === "boolean"
        ? json.accepts_new_submissions
        : acceptsNewSubmissions;
    if (typeof json.accepts_new_submissions === "boolean") {
      setAcceptsNewSubmissions(json.accepts_new_submissions);
    }
    const eligible = mapped.filter(
      (s) => s.status !== "approved" && (nextAcceptsNew || s.status === "replacement_requested"),
    );
    const nextPending =
      eligible.find((s) => s.status === "replacement_requested" || s.status === "pending") ??
      eligible[0] ??
      null;
    setSelectedSlotIdState(nextPending?.id ?? null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dropbox) return;
    if (selectedFiles.length === 0 || isUploading) return;
    if (hasChecklist && !selectedSlot) {
      setErrorMessage("Select an unapproved document checklist slot first.");
      return;
    }
    if (!extensionCheck.allMatch && selectedSlot?.strictExtensions) {
      setErrorMessage(
        `This document slot only accepts: ${acceptedSlotExtensions.map((e) => `.${e}`).join(", ")}.`,
      );
      return;
    }
    if (!extensionCheck.allMatch && !allowFormatMismatchOverride) {
      setErrorMessage(
        "Confirm the format mismatch warning below or choose a matching file format.",
      );
      return;
    }

    const activeDropbox = dropbox;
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
    setCanRetryRemaining(false);
    pendingDropboxResumeRef.current = null;
    setTelemetry(null);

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
      label: "Completing quick browser check...",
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

      const resolvedOwnerKeyVersion =
        initData.owner_key_version ?? activeDropbox.ownerKeyVersion ?? undefined;

      const completeBody = JSON.stringify({
        transfer_uuid: initData.transfer_uuid,
        ...(quorumEnvelopes
          ? {
              recipient_envelopes: quorumEnvelopes.map((env) => ({
                user_id: env.userId,
                share_index: env.shareIndex,
                ...(env.keyVersion !== undefined
                  ? { recipient_key_version: env.keyVersion }
                  : {}),
                ephemeral_public_key: encodeBase64Url(env.ephemeralPublicKey),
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
                  ephemeral_public_key: encodeBase64Url(env.ephemeralPublicKey),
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
      });

      const completedIndices = new Set<number>();
      uploadControllerRef.current?.dispose();
      const controller = new TransferController({
        attachWindowListeners: true,
      });
      uploadControllerRef.current = controller;

      setProgress({
        completedChunks: 0,
        totalChunks: chunkCount,
        label: `Encrypting & uploading parts (0/${chunkCount})...`,
      });

      try {
        await uploadEncryptedChunksParallel({
          source: payloadSource,
          payloadKey: transferKeys.payloadKey,
          transferUuid: initData.transfer_uuid,
          chunkCount,
          uploadUrls: initData.upload_urls,
          completedIndices,
          controller,
          onTelemetry: setTelemetry,
          onProgress: ({ completedChunks, totalChunks }) => {
            setProgress({
              completedChunks,
              totalChunks,
              label: `Encrypting & uploading parts (${completedChunks}/${totalChunks})...`,
            });
          },
        });
      } catch (uploadErr) {
        if (!(uploadErr instanceof TransferCancelledError)) {
          pendingDropboxResumeRef.current = {
            dropboxId: activeDropbox.id,
            transferUuid: initData.transfer_uuid,
            payloadSource,
            payloadKey: transferKeys.payloadKey,
            chunkCount,
            uploadUrls: initData.upload_urls,
            completedIndices,
            completeBody,
            slotLabel: selectedSlot?.label ?? null,
          };
          setCanRetryRemaining(true);
        }
        throw uploadErr;
      } finally {
        controller.dispose();
        if (uploadControllerRef.current === controller) {
          uploadControllerRef.current = null;
        }
      }

      const completeRes = await fetch(
        `/api/dropboxes/${activeDropbox.id}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: completeBody,
        },
      );

      if (!completeRes.ok) {
        const err = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to finalize encrypted delivery.");
      }

      pendingDropboxResumeRef.current = null;
      setCanRetryRemaining(false);
      setLastDeliveredSlotLabel(selectedSlot?.label ?? null);
      setDeliveredTransferId(initData.transfer_uuid);
      setSelectedFiles([]);
      setAllowFormatMismatchOverride(false);
      setIntakeValues({});
      setProgress(null);
      setTelemetry(null);
      if (hasChecklist) {
        await refreshPublicChecklist(activeDropbox.id).catch(() => undefined);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof TransferCancelledError
          ? "Upload canceled. No files were delivered."
          : error instanceof Error
            ? error.message
            : "Unexpected encryption or upload error.",
      );
      setProgress(null);
      setTelemetry(null);
    } finally {
      mtk.fill(0);
      setIsUploading(false);
    }
  }

  async function handleRetryRemainingUpload() {
    const resume = pendingDropboxResumeRef.current;
    if (!resume || isUploading) return;

    setIsUploading(true);
    setErrorMessage(null);
    setCanRetryRemaining(false);
    setTelemetry(null);

    uploadControllerRef.current?.dispose();
    const controller = new TransferController({
      attachWindowListeners: true,
    });
    uploadControllerRef.current = controller;

    setProgress({
      completedChunks: resume.completedIndices.size,
      totalChunks: resume.chunkCount,
      label: `Retrying remaining parts (${resume.completedIndices.size}/${resume.chunkCount})...`,
    });

    try {
      await uploadEncryptedChunksParallel({
        source: resume.payloadSource,
        payloadKey: resume.payloadKey,
        transferUuid: resume.transferUuid,
        chunkCount: resume.chunkCount,
        uploadUrls: resume.uploadUrls,
        skipChunkIndices: resume.completedIndices,
        completedIndices: resume.completedIndices,
        controller,
        onTelemetry: setTelemetry,
        onProgress: ({ completedChunks, totalChunks }) => {
          setProgress({
            completedChunks,
            totalChunks,
            label: `Retrying remaining parts (${completedChunks}/${totalChunks})...`,
          });
        },
      });

      const completeRes = await fetch(
        `/api/dropboxes/${resume.dropboxId}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: resume.completeBody,
        },
      );

      if (!completeRes.ok) {
        const err = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to finalize encrypted delivery.");
      }

      pendingDropboxResumeRef.current = null;
      setLastDeliveredSlotLabel(resume.slotLabel);
      setDeliveredTransferId(resume.transferUuid);
      setSelectedFiles([]);
      setAllowFormatMismatchOverride(false);
      setIntakeValues({});
      setProgress(null);
      setTelemetry(null);
      if (hasChecklist) {
        await refreshPublicChecklist(resume.dropboxId).catch(() => undefined);
      }
    } catch (error) {
      if (error instanceof TransferCancelledError) {
        pendingDropboxResumeRef.current = null;
        setCanRetryRemaining(false);
        setErrorMessage("Upload canceled. No files were delivered.");
      } else {
        setCanRetryRemaining(true);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "Network interrupted while retrying remaining parts.",
        );
      }
      setProgress(null);
      setTelemetry(null);
    } finally {
      controller.dispose();
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
      }
      setIsUploading(false);
    }
  }

  function resetDeliveredState() {
    setDeliveredTransferId(null);
    setLastDeliveredSlotLabel(null);
  }

  return {
    slots,
    acceptsNewSubmissions,
    selectedSlotId,
    setSelectedSlotId,
    selectedFiles,
    setSelectedFiles,
    intakeValues,
    setIntakeValues,
    isUploading,
    progress,
    telemetry,
    canRetryRemaining,
    errorMessage,
    setErrorMessage,
    deliveredTransferId,
    lastDeliveredSlotLabel,
    qrModalTarget,
    setQrModalTarget,
    showCaptureModal,
    setShowCaptureModal,
    allowFormatMismatchOverride,
    setAllowFormatMismatchOverride,
    acceptedSlotExtensions,
    extensionCheck,
    acceptAttribute,
    blockedByExtensionMismatch,
    intakeFields,
    hasChecklist,
    selectedSlot,
    isQuorum,
    submittedOrApprovedCount,
    approvedSlotCount,
    openQrForSlot,
    handlePauseUpload,
    handleResumeUpload,
    handleCancelUpload,
    handleRetryRemainingUpload,
    handleSubmit,
    resetDeliveredState,
  };
}
