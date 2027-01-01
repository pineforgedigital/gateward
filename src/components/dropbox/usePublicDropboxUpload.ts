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
import {
  checkFilesAgainstSlotExtensions,
  formatAcceptAttribute,
  type SlotExtensionCheckResult,
} from "@/lib/dropboxes/format-hints";
import type {
  ChecklistSlotStatus,
  DropboxChecklistSlotPublic,
} from "@/lib/dropboxes/validation";
import { buildPowHeaders } from "@/lib/security/pow-client";
import { formatBytes } from "@/lib/transfers/format";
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

export interface DeliveredChecklistItem {
  readonly transferId: string;
  readonly slotLabel: string | null;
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
  const isSlotOpenForSubmission = (
    slot: DropboxChecklistSlotPublic,
    allowsNew: boolean,
  ) =>
    slot.status !== "approved" &&
    (allowsNew || slot.status === "replacement_requested");

  const matchedInitSlot = initialSlotKey
    ? initialSlots.find((s) => s.slotKey === initialSlotKey) ?? null
    : null;
  const defaultSlot =
    matchedInitSlot && isSlotOpenForSubmission(matchedInitSlot, initialAcceptsNew)
      ? matchedInitSlot
      : initialSlots.find((s) => isSlotOpenForSubmission(s, initialAcceptsNew)) ??
        null;

  const [slots, setSlots] = useState<DropboxChecklistSlotPublic[]>(initialSlots);
  const [acceptsNewSubmissions, setAcceptsNewSubmissions] = useState<boolean>(
    initialAcceptsNew,
  );
  const [selectedSlotId, setSelectedSlotIdState] = useState<string | null>(
    defaultSlot?.id ?? null,
  );
  // Single-dropzone state (used when !hasChecklist)
  const [selectedFiles, setSelectedFilesState] = useState<File[]>([]);
  // Per-slot staging state (used when hasChecklist for single-pass uploads)
  const [filesBySlotId, setFilesBySlotId] = useState<Record<string, File[]>>({});
  const [formatOverrideBySlotId, setFormatOverrideBySlotId] = useState<
    Record<string, boolean>
  >({});
  const [captureTargetSlotId, setCaptureTargetSlotId] = useState<string | null>(
    null,
  );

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
    slotId: string | null;
    slotLabel: string | null;
    priorDelivered: DeliveredChecklistItem[];
    intakeResponses: IntakeResponseEntry[];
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

  function setSelectedFiles(next: File[] | ((prev: File[]) => File[])) {
    resetResumeState();
    setSelectedFilesState(next);
  }

  function setFilesForSlot(slotId: string, nextFiles: File[]) {
    if (!dropbox) return;
    if (nextFiles.length > 50) {
      setErrorMessage("A maximum of 50 files can be attached to one document.");
      return;
    }
    const combinedBytes = nextFiles.reduce((sum, f) => sum + f.size, 0);
    if (combinedBytes > dropbox.maxSizeBytes) {
      setErrorMessage(
        `Total size (${formatBytes(combinedBytes)}) exceeds the ${formatBytes(dropbox.maxSizeBytes)} limit.`,
      );
      return;
    }
    resetResumeState();
    setFilesBySlotId((prev) => {
      const copy = { ...prev };
      if (nextFiles.length === 0) {
        delete copy[slotId];
      } else {
        copy[slotId] = nextFiles;
      }
      return copy;
    });
    setFormatOverrideBySlotId((prev) => ({ ...prev, [slotId]: false }));
    setErrorMessage(null);
  }

  function appendFilesForSlot(slotId: string, incoming: File[]) {
    if (incoming.length === 0 || !dropbox) return;
    const current = filesBySlotId[slotId] ?? [];
    setFilesForSlot(slotId, [...current, ...incoming]);
  }

  function removeFileFromSlot(slotId: string, fileIndex: number) {
    const current = filesBySlotId[slotId] ?? [];
    const next = current.filter((_, idx) => idx !== fileIndex);
    setFilesForSlot(slotId, next);
  }

  function setFormatOverrideForSlot(slotId: string, allow: boolean) {
    setFormatOverrideBySlotId((prev) => ({ ...prev, [slotId]: allow }));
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
  const [deliveredItems, setDeliveredItems] = useState<DeliveredChecklistItem[]>(
    [],
  );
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
  const allowPartialSubmission = dropbox?.allowPartialSubmission ?? true;

  const openSlots = slots.filter((s) =>
    isSlotOpenForSubmission(s, acceptsNewSubmissions),
  );
  const stagedSlots = hasChecklist
    ? openSlots.filter((s) => (filesBySlotId[s.id]?.length ?? 0) > 0)
    : [];
  const totalStagedFileCount = stagedSlots.reduce(
    (sum, s) => sum + (filesBySlotId[s.id]?.length ?? 0),
    0,
  );
  const missingRequiredSlots = hasChecklist
    ? openSlots.filter(
        (s) =>
          s.required &&
          (s.status === "pending" || s.status === "replacement_requested") &&
          (filesBySlotId[s.id]?.length ?? 0) === 0,
      )
    : [];

  const slotExtensionChecks: Record<string, SlotExtensionCheckResult<File>> = {};
  for (const slot of openSlots) {
    const slotFiles = filesBySlotId[slot.id] ?? [];
    slotExtensionChecks[slot.id] = checkFilesAgainstSlotExtensions(
      slotFiles,
      slot.acceptedExtensions ?? [],
    );
  }

  const blockedByAnyExtensionMismatch = stagedSlots.some((slot) => {
    const check = slotExtensionChecks[slot.id];
    if (!check || check.allMatch) return false;
    return Boolean(slot.strictExtensions) || !formatOverrideBySlotId[slot.id];
  });
  const blockedByPartialPolicy =
    hasChecklist && !allowPartialSubmission && missingRequiredSlots.length > 0;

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
    const url = slotKey
      ? `${baseUrl}?slot=${encodeURIComponent(slotKey)}`
      : baseUrl;
    setQrModalTarget({
      title: slotLabel ? `Scan to upload "${slotLabel}"` : "Scan with your phone",
      description: slotLabel
        ? "Scan this QR code with your phone camera to upload pages directly for this document."
        : "Scan this QR code with your phone camera to upload documents securely from mobile.",
      url,
    });
  }

  function openCaptureForSlot(slotId: string | null) {
    setCaptureTargetSlotId(slotId);
    setShowCaptureModal(true);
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
    const mapped: DropboxChecklistSlotPublic[] = json.checklist_slots.map(
      (s) => ({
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
      }),
    );
    setSlots(mapped);
    const nextAcceptsNew =
      typeof json.accepts_new_submissions === "boolean"
        ? json.accepts_new_submissions
        : acceptsNewSubmissions;
    if (typeof json.accepts_new_submissions === "boolean") {
      setAcceptsNewSubmissions(json.accepts_new_submissions);
    }
    const eligible = mapped.filter((s) =>
      isSlotOpenForSubmission(s, nextAcceptsNew),
    );
    const nextPending =
      eligible.find(
        (s) => s.status === "replacement_requested" || s.status === "pending",
      ) ??
      eligible[0] ??
      null;
    setSelectedSlotIdState(nextPending?.id ?? null);
  }

  async function uploadSingleEncryptedBundle(params: {
    activeDropbox: PublicDropboxInfo;
    files: File[];
    slot: DropboxChecklistSlotPublic | null;
    intakeResponses: IntakeResponseEntry[];
    batchIndex: number;
    batchTotal: number;
    priorDelivered: DeliveredChecklistItem[];
  }): Promise<string> {
    const {
      activeDropbox,
      files,
      slot,
      intakeResponses,
      batchIndex,
      batchTotal,
      priorDelivered,
    } = params;
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    const batchPrefix =
      batchTotal > 1 && slot
        ? `Sending ${batchIndex + 1} of ${batchTotal}: ${slot.label} — `
        : batchTotal > 1
          ? `Sending ${batchIndex + 1} of ${batchTotal} — `
          : "";

    const metadata: TransferMetadata =
      files.length === 1
        ? {
            version: 1,
            kind: "file",
            filename: files[0]!.name,
            mimeType: files[0]!.type || "application/octet-stream",
            originalSizeBytes: files[0]!.size,
            chunkCount: calculateChunkCount(files[0]!.size),
            chunkSizeBytes: CHUNK_SIZE_BYTES,
            ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
          }
        : {
            ...buildBundleManifest(files, CHUNK_SIZE_BYTES),
            ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
          };
    const chunkCount = metadata.chunkCount;

    setProgress({
      completedChunks: 0,
      totalChunks: chunkCount,
      label: `${batchPrefix}Completing quick browser check...`,
      indeterminate: true,
    });

    const mtk = generateMasterTransferKey();
    try {
      const powHeaders = await buildPowHeaders("dropbox_init");

      setProgress({
        completedChunks: 0,
        totalChunks: chunkCount,
        label: `${batchPrefix}Preparing encrypted upload...`,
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
          total_size_bytes: totalBytes,
          ...(slot ? { checklist_slot_id: slot.id } : {}),
        }),
      });

      if (!initRes.ok) {
        const err = (await initRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? "Unable to initialize encrypted upload.",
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

      const transferKeysPromise = deriveTransferKeys(
        mtk,
        initData.transfer_uuid,
      );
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
          throw new Error("Request owner public key is missing.");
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
        files.length === 1 ? fromBlob(files[0]!) : fromBlobs(files);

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
        label: `${batchPrefix}Encrypting & uploading (0/${chunkCount})...`,
      });

      const resumeEntry = {
        dropboxId: activeDropbox.id,
        transferUuid: initData.transfer_uuid,
        payloadSource,
        payloadKey: transferKeys.payloadKey,
        chunkCount,
        uploadUrls: initData.upload_urls,
        completedIndices,
        completeBody,
        slotId: slot?.id ?? null,
        slotLabel: slot?.label ?? null,
        priorDelivered,
        intakeResponses,
      };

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
              label: `${batchPrefix}Encrypting & uploading (${completedChunks}/${totalChunks})...`,
            });
          },
        });
      } catch (uploadErr) {
        if (!(uploadErr instanceof TransferCancelledError)) {
          pendingDropboxResumeRef.current = resumeEntry;
          setCanRetryRemaining(true);
        }
        throw uploadErr;
      } finally {
        controller.dispose();
        if (uploadControllerRef.current === controller) {
          uploadControllerRef.current = null;
        }
      }

      // Preserve resume state across transient /complete failures so users never re-upload chunks.
      pendingDropboxResumeRef.current = resumeEntry;
      const completeRes = await fetch(
        `/api/dropboxes/${activeDropbox.id}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: completeBody,
        },
      );

      if (!completeRes.ok) {
        setCanRetryRemaining(true);
        const err = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to finalize encrypted delivery.");
      }

      pendingDropboxResumeRef.current = null;
      setCanRetryRemaining(false);
      return initData.transfer_uuid;
    } finally {
      mtk.fill(0);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dropbox || isUploading) return;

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

    if (hasChecklist) {
      if (stagedSlots.length === 0) {
        setErrorMessage("Attach at least one file above before sending.");
        return;
      }
      if (blockedByPartialPolicy) {
        setErrorMessage(
          `Please attach all required documents first: ${missingRequiredSlots.map((s) => s.label).join(", ")}.`,
        );
        return;
      }
      if (blockedByAnyExtensionMismatch) {
        setErrorMessage(
          "Please review the file type notice on the highlighted document card before sending.",
        );
        return;
      }

      setIsUploading(true);
      setErrorMessage(null);
      setCanRetryRemaining(false);
      pendingDropboxResumeRef.current = null;
      setTelemetry(null);

      const delivered: DeliveredChecklistItem[] = [];
      try {
        for (let i = 0; i < stagedSlots.length; i += 1) {
          const slot = stagedSlots[i]!;
          const files = filesBySlotId[slot.id] ?? [];
          if (files.length === 0) continue;
          const transferId = await uploadSingleEncryptedBundle({
            activeDropbox,
            files,
            slot,
            intakeResponses,
            batchIndex: i,
            batchTotal: stagedSlots.length,
            priorDelivered: [...delivered],
          });
          delivered.push({ transferId, slotLabel: slot.label });
          // Remove delivered slot and mark it submitted immediately so a later blip never duplicates or locks retries.
          setFilesBySlotId((prev) => {
            const copy = { ...prev };
            delete copy[slot.id];
            return copy;
          });
          setFormatOverrideBySlotId((prev) => {
            const copy = { ...prev };
            delete copy[slot.id];
            return copy;
          });
          setSlots((prev) =>
            prev.map((s) =>
              s.id === slot.id ? { ...s, status: "submitted" } : s,
            ),
          );
        }

        pendingDropboxResumeRef.current = null;
        setCanRetryRemaining(false);
        const last = delivered[delivered.length - 1] ?? null;
        setDeliveredItems(delivered);
        setLastDeliveredSlotLabel(last?.slotLabel ?? null);
        setDeliveredTransferId(last?.transferId ?? null);
        setIntakeValues({});
        setProgress(null);
        setTelemetry(null);
        await refreshPublicChecklist(activeDropbox.id).catch(() => undefined);
      } catch (error) {
        setErrorMessage(
          error instanceof TransferCancelledError
            ? "Upload canceled."
            : error instanceof Error
              ? error.message
              : "Unexpected encryption or upload error.",
        );
        setProgress(null);
        setTelemetry(null);
        if (delivered.length > 0) {
          await refreshPublicChecklist(activeDropbox.id).catch(() => undefined);
        }
      } finally {
        setIsUploading(false);
      }
      return;
    }

    // Non-checklist single dropzone flow (unchanged)
    if (selectedFiles.length === 0) return;
    if (!extensionCheck.allMatch && selectedSlot?.strictExtensions) {
      setErrorMessage(
        `This document only accepts: ${acceptedSlotExtensions.map((e) => `.${e}`).join(", ")}.`,
      );
      return;
    }
    if (!extensionCheck.allMatch && !allowFormatMismatchOverride) {
      setErrorMessage(
        "Confirm the format mismatch warning below or choose a matching file format.",
      );
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);
    setCanRetryRemaining(false);
    pendingDropboxResumeRef.current = null;
    setTelemetry(null);

    try {
      const transferId = await uploadSingleEncryptedBundle({
        activeDropbox,
        files: selectedFiles,
        slot: null,
        intakeResponses,
        batchIndex: 0,
        batchTotal: 1,
        priorDelivered: [],
      });
      pendingDropboxResumeRef.current = null;
      setCanRetryRemaining(false);
      setDeliveredItems([{ transferId, slotLabel: null }]);
      setLastDeliveredSlotLabel(null);
      setDeliveredTransferId(transferId);
      setSelectedFiles([]);
      setAllowFormatMismatchOverride(false);
      setIntakeValues({});
      setProgress(null);
      setTelemetry(null);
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

      const delivered: DeliveredChecklistItem[] = [
        ...resume.priorDelivered,
        { transferId: resume.transferUuid, slotLabel: resume.slotLabel },
      ];
      pendingDropboxResumeRef.current = null;
      const completedSlotId = resume.slotId;
      if (completedSlotId) {
        setFilesBySlotId((prev) => {
          const copy = { ...prev };
          delete copy[completedSlotId];
          return copy;
        });
        setFormatOverrideBySlotId((prev) => {
          const copy = { ...prev };
          delete copy[completedSlotId];
          return copy;
        });
        setSlots((prev) =>
          prev.map((s) =>
            s.id === completedSlotId ? { ...s, status: "submitted" } : s,
          ),
        );
      }

      controller.dispose();
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
      }

      // If more checklist slots are still staged behind the resumed slot, continue uploading them before finishing.
      const remainingSlots =
        hasChecklist && dropbox
          ? slots.filter(
              (s) =>
                s.id !== completedSlotId &&
                isSlotOpenForSubmission(s, acceptsNewSubmissions) &&
                (filesBySlotId[s.id]?.length ?? 0) > 0,
            )
          : [];

      if (remainingSlots.length > 0 && dropbox) {
        for (let i = 0; i < remainingSlots.length; i += 1) {
          const nextSlot = remainingSlots[i]!;
          const nextFiles = filesBySlotId[nextSlot.id] ?? [];
          if (nextFiles.length === 0) continue;
          const nextTransferId = await uploadSingleEncryptedBundle({
            activeDropbox: dropbox,
            files: nextFiles,
            slot: nextSlot,
            intakeResponses: resume.intakeResponses,
            batchIndex: delivered.length,
            batchTotal: delivered.length + (remainingSlots.length - i),
            priorDelivered: [...delivered],
          });
          delivered.push({ transferId: nextTransferId, slotLabel: nextSlot.label });
          setFilesBySlotId((prev) => {
            const copy = { ...prev };
            delete copy[nextSlot.id];
            return copy;
          });
          setFormatOverrideBySlotId((prev) => {
            const copy = { ...prev };
            delete copy[nextSlot.id];
            return copy;
          });
          setSlots((prev) =>
            prev.map((s) =>
              s.id === nextSlot.id ? { ...s, status: "submitted" } : s,
            ),
          );
        }
      }

      const lastDelivered = delivered[delivered.length - 1] ?? null;
      setDeliveredItems(delivered);
      setLastDeliveredSlotLabel(lastDelivered?.slotLabel ?? resume.slotLabel);
      setDeliveredTransferId(lastDelivered?.transferId ?? resume.transferUuid);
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
        setErrorMessage(
          resume.priorDelivered.length > 0
            ? `Upload canceled. ${resume.priorDelivered.length} earlier document${resume.priorDelivered.length === 1 ? "" : "s"} ${resume.priorDelivered.length === 1 ? "was" : "were"} already delivered.`
            : "Upload canceled. No files were delivered.",
        );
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
      if (hasChecklist && resume.priorDelivered.length > 0) {
        await refreshPublicChecklist(resume.dropboxId).catch(() => undefined);
      }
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
    setDeliveredItems([]);
  }

  return {
    slots,
    openSlots,
    stagedSlots,
    totalStagedFileCount,
    missingRequiredSlots,
    allowPartialSubmission,
    filesBySlotId,
    setFilesForSlot,
    appendFilesForSlot,
    removeFileFromSlot,
    formatOverrideBySlotId,
    setFormatOverrideForSlot,
    slotExtensionChecks,
    blockedByAnyExtensionMismatch,
    blockedByPartialPolicy,
    captureTargetSlotId,
    openCaptureForSlot,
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
    deliveredItems,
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
