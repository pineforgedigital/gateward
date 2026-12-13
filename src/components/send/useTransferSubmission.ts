"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AcceptedContactTarget,
  type CompletedTransfer,
  type DeliveryChannel,
  type PendingUndoSend,
  UNDO_SEND_SECONDS,
} from "@/components/send/types";
import {
  buildBundleManifest,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  type ChunkByteSource,
  decodeBase64Url,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  encodeMasterTransferKey,
  encryptMetadata,
  encryptTransferLabel,
  fromBlob,
  fromBlobs,
  fromBytes,
  generateMasterTransferKey,
  generatePinSalt,
  generateServerKeyShare,
  TRANSFER_MAX_TAGS,
  type TransferMetadata,
  wrapMtkForRecipient,
} from "@/lib/crypto";
import {
  TransferCancelledError,
  TransferController,
  type TransferTelemetrySnapshot,
} from "@/lib/transfers/resilient-transfer";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

interface InitResponse {
  transfer_uuid: string;
  expires_at: string;
  upload_urls: string[];
}

export interface UploadProgress {
  completedChunks: number;
  totalChunks: number;
  statusMessage: string;
}

interface PendingResumeUpload {
  transferUuid: string;
  chunkSource: ChunkByteSource;
  chunkCount: number;
  mtkCopy: Uint8Array<ArrayBuffer>;
  payloadKey: CryptoKey;
  encryptedMetadata: Uint8Array<ArrayBuffer>;
  encryptedOutboundLabel: string | null;
  expiresAt: string;
  burnAfterView: boolean;
  pinProtected: boolean;
  isSplitKeyEmail: boolean;
  recipientEmail: string;
  contactDrop?: {
    recipientEmail: string;
    ephemeralPublicKey: string;
    wrappedMtk: string;
    recipientKeyVersion: number;
    encryptedMetadata: string;
    encryptedSenderLabel?: string;
  };
}

export interface SubmitTransferParams {
  mode: "secret" | "file";
  secretText: string;
  selectedFiles: File[];
  selectedBundleBytes: number;
  plannedChunks: number;
  deliveryChannel: DeliveryChannel;
  matchedContact: AcceptedContactTarget | null;
  normalizedEmail: string;
  ttlSeconds: number;
  burnAfterView: boolean;
  selectedMatterId: string;
  selectedOrganizationId: string | null;
  maxDownloads: number | null;
  availableAtLocal: string;
  effectivePinEnabled: boolean;
  pinInput: string;
  requireAttestation: boolean;
  requiredAttestationCount: number;
  effectiveWatermarkPreview: boolean;
  requireFenceView: boolean;
  reminderOffsetHours: "" | "6" | "24";
  reminderEmail: string;
  privateLabel: string;
  privateNote: string;
  privateTagsInput: string;
  isUnlocked: boolean;
  userId: string | null;
  getKek: () => CryptoKey | null;
  onSuccessCleanup: () => void;
}

export function useTransferSubmission() {
  const dispatchInFlightRef = useRef(false);
  const pendingResumeRef = useRef<PendingResumeUpload | null>(null);
  const uploadControllerRef = useRef<TransferController | null>(null);
  const completedIndicesRef = useRef<Set<number>>(new Set());

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [telemetry, setTelemetry] = useState<TransferTelemetrySnapshot | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);
  const [canResumeUpload, setCanResumeUpload] = useState(false);

  const [pendingUndo, setPendingUndo] = useState<PendingUndoSend | null>(null);
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(UNDO_SEND_SECONDS);
  const [isDispatchingEmail, setIsDispatchingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [completed, setCompleted] = useState<CompletedTransfer | null>(null);

  useEffect(() => {
    const clearPendingResume = () => {
      if (uploadControllerRef.current) {
        uploadControllerRef.current.cancel();
        uploadControllerRef.current.dispose();
        uploadControllerRef.current = null;
      }
      completedIndicesRef.current.clear();
      if (pendingResumeRef.current) {
        pendingResumeRef.current.mtkCopy.fill(0);
        pendingResumeRef.current = null;
      }
    };
    window.addEventListener("pagehide", clearPendingResume);
    return () => {
      window.removeEventListener("pagehide", clearPendingResume);
      clearPendingResume();
    };
  }, []);

  async function refreshUploadUrlsForTransfer(
    transferUuid: string,
  ): Promise<Record<number, string>> {
    const res = await fetch(`/api/transfers/${transferUuid}/resume`, {
      method: "POST",
    });
    if (!res.ok) {
      throw new Error("Unable to refresh upload URLs.");
    }
    const json = (await res.json()) as {
      uploaded_chunks?: number[];
      upload_urls: Record<number, string>;
    };
    if (Array.isArray(json.uploaded_chunks)) {
      for (const idx of json.uploaded_chunks) {
        completedIndicesRef.current.add(idx);
      }
    }
    return json.upload_urls;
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

  const dispatchPendingEmail = useCallback(async (pending: PendingUndoSend) => {
    if (dispatchInFlightRef.current) return;
    dispatchInFlightRef.current = true;
    setIsDispatchingEmail(true);
    setEmailError(null);

    try {
      if (pending.kind === "split_key_email") {
        const res = await fetch(
          `/api/transfers/${pending.transferUuid}/send-email`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              recipient_email: pending.recipientEmail,
              key_a: pending.keyABase64Url,
            }),
          },
        );
        const data = (await res.json().catch(() => null)) as {
          sent?: boolean;
          queued?: boolean;
          error?: string;
        } | null;
        if (!res.ok) {
          throw new Error(
            data?.error ?? "Failed to send transfer notification email.",
          );
        }

        setPendingUndo(null);
        setCompleted({
          channel: "split_key_email",
          recipientEmail: pending.recipientEmail,
          transferUuid: pending.transferUuid,
          expiresAt: pending.expiresAt,
          burnAfterView: pending.burnAfterView,
          pinProtected: pending.pinProtected,
          emailQueued: Boolean(data?.queued && !data?.sent),
        });
      } else {
        const res = await fetch(
          `/api/transfers/contact-drop/${pending.transferUuid}/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ephemeral_public_key: pending.ephemeralPublicKey,
              wrapped_mtk: pending.wrappedMtk,
              recipient_key_version: pending.recipientKeyVersion,
              encrypted_metadata: pending.encryptedMetadata,
              ...(pending.encryptedSenderLabel
                ? { encrypted_sender_label: pending.encryptedSenderLabel }
                : {}),
              notify_recipient_email: true,
            }),
          },
        );
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        if (!res.ok) {
          throw new Error(
            data?.error ??
              "Failed to finish direct contact delivery and notify recipient.",
          );
        }

        setPendingUndo(null);
        setCompleted({
          channel: "contact_drop",
          recipientEmail: pending.recipientEmail,
          transferUuid: pending.transferUuid,
          expiresAt: pending.expiresAt,
          burnAfterView: pending.burnAfterView,
          pinProtected: false,
        });
      }
    } catch (error) {
      setEmailError(
        error instanceof Error
          ? error.message
          : "Email dispatch failed. You can retry or cancel and delete.",
      );
    } finally {
      dispatchInFlightRef.current = false;
      setIsDispatchingEmail(false);
    }
  }, []);

  useEffect(() => {
    if (!pendingUndo || isDispatchingEmail || emailError || isCancelling) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (undoSecondsLeft <= 1) {
        setUndoSecondsLeft(0);
        void dispatchPendingEmail(pendingUndo);
      } else {
        setUndoSecondsLeft((prev) => Math.max(0, prev - 1));
      }
    }, 1000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    pendingUndo,
    undoSecondsLeft,
    isDispatchingEmail,
    emailError,
    isCancelling,
    dispatchPendingEmail,
  ]);

  async function handleCancelAndBurnPending() {
    if (!pendingUndo || isCancelling) return;
    setIsCancelling(true);
    setEmailError(null);
    try {
      const res = await fetch(
        `/api/transfers/${pendingUndo.transferUuid}/burn`,
        {
          method: "POST",
        },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to cancel and delete transfer.");
      }

      setPendingUndo(null);
      setUndoSecondsLeft(UNDO_SEND_SECONDS);
      setErrorMessage(
        "Transfer canceled and permanently deleted before email delivery.",
      );
    } catch (error) {
      setEmailError(
        error instanceof Error
          ? error.message
          : "Could not cancel and delete transfer.",
      );
    } finally {
      setIsCancelling(false);
    }
  }

  async function buildOptionalEncryptedLabel(
    transferUuid: string,
    params: Pick<
      SubmitTransferParams,
      "privateLabel" | "privateNote" | "privateTagsInput" | "isUnlocked" | "userId" | "getKek"
    >,
  ): Promise<string | undefined> {
    const trimmedLabel = params.privateLabel.trim();
    if (!trimmedLabel) return undefined;
    const kek = params.getKek();
    if (!params.isUnlocked || !kek || !params.userId) {
      throw new Error(
        "Unlock your account keys before attaching a private label, or clear the label field to continue.",
      );
    }
    const tags = params.privateTagsInput
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, TRANSFER_MAX_TAGS);
    const encrypted = await encryptTransferLabel(
      {
        version: 1,
        label: trimmedLabel,
        ...(params.privateNote.trim() ? { note: params.privateNote.trim() } : {}),
        ...(tags.length > 0 ? { tags } : {}),
      },
      kek,
      transferUuid,
      params.userId,
    );
    return encodeBase64Url(encrypted);
  }

  async function submitTransfer(params: SubmitTransferParams) {
    setIsSubmitting(true);
    setErrorMessage(null);
    setEmailError(null);
    setProgress({
      completedChunks: 0,
      totalChunks: Math.max(1, params.plannedChunks),
      statusMessage: params.effectivePinEnabled
        ? "Securing passcode key in your browser..."
        : "Preparing encrypted upload...",
    });

    let mtk: Uint8Array<ArrayBuffer> | null = null;
    let serverKeyShare: Uint8Array<ArrayBuffer> | null = null;
    let pinKey: Uint8Array<ArrayBuffer> | null = null;

    try {
      const secretBytes =
        params.mode === "secret"
          ? new TextEncoder().encode(params.secretText)
          : null;
      const totalSizeBytes =
        params.mode === "secret"
          ? secretBytes!.byteLength
          : params.selectedBundleBytes;

      let metadata: TransferMetadata;
      let chunkSource: ChunkByteSource;
      if (params.mode === "secret") {
        const chunkCount = calculateChunkCount(totalSizeBytes);
        metadata = {
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: totalSizeBytes,
          chunkCount,
          chunkSizeBytes: CHUNK_SIZE_BYTES,
        };
        chunkSource = fromBytes(secretBytes!);
      } else if (params.selectedFiles.length === 1) {
        const single = params.selectedFiles[0]!;
        const chunkCount = calculateChunkCount(single.size);
        metadata = {
          version: 1,
          kind: "file",
          filename: single.name,
          mimeType: single.type || "application/octet-stream",
          originalSizeBytes: single.size,
          chunkCount,
          chunkSizeBytes: CHUNK_SIZE_BYTES,
        };
        chunkSource = fromBlob(single);
      } else {
        metadata = buildBundleManifest(params.selectedFiles, CHUNK_SIZE_BYTES);
        chunkSource = fromBlobs(params.selectedFiles);
      }

      if (pendingResumeRef.current) {
        pendingResumeRef.current.mtkCopy.fill(0);
        pendingResumeRef.current = null;
      }
      setCanResumeUpload(false);

      const chunkCount = metadata.chunkCount;

      if (params.deliveryChannel === "email" && params.matchedContact !== null) {
        setProgress({
          completedChunks: 0,
          totalChunks: Math.max(1, chunkCount),
          statusMessage: "Preparing direct contact delivery...",
        });

        setUpgradeNotice(null);
        const initRes = await fetch("/api/transfers/contact-drop/init", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient_id: params.matchedContact.contactUserId,
            chunk_count: chunkCount,
            total_size_bytes: totalSizeBytes,
            ttl_seconds: params.ttlSeconds,
            burn_after_view: params.burnAfterView,
          }),
        });
        const initData = (await initRes.json().catch(() => null)) as
          | (InitResponse & { error?: string; message?: string })
          | null;

        if (
          initRes.status === 403 &&
          initData?.error === "PLAN_UPGRADE_REQUIRED"
        ) {
          const msg =
            initData.message ??
            "This transfer exceeds your current plan limits. Upgrade in Billing & Plan to continue.";
          setUpgradeNotice(msg);
          throw new Error(msg);
        }

        if (
          !initRes.ok ||
          !initData?.transfer_uuid ||
          !Array.isArray(initData.upload_urls) ||
          initData.upload_urls.length !== chunkCount
        ) {
          throw new Error(
            initData?.error ?? "Failed to start direct contact delivery.",
          );
        }

        mtk = generateMasterTransferKey();
        const [wrapped, subkeys] = await Promise.all([
          wrapMtkForRecipient(
            mtk,
            decodeBase64Url(params.matchedContact.publicKey),
            initData.transfer_uuid,
          ),
          deriveTransferKeys(mtk, initData.transfer_uuid),
        ]);

        const encryptedMetadata = await encryptMetadata(
          metadata,
          subkeys.metadataKey,
          initData.transfer_uuid,
        );

        const encryptedContactLabel = await buildOptionalEncryptedLabel(
          initData.transfer_uuid,
          params,
        );

        uploadControllerRef.current?.dispose();
        const contactController = new TransferController({
          attachWindowListeners: true,
        });
        uploadControllerRef.current = contactController;
        completedIndicesRef.current = new Set();
        setTelemetry(null);

        try {
          await uploadEncryptedChunksParallel({
            source: chunkSource,
            payloadKey: subkeys.payloadKey,
            transferUuid: initData.transfer_uuid,
            chunkCount,
            uploadUrls: initData.upload_urls,
            completedIndices: completedIndicesRef.current,
            controller: contactController,
            onTelemetry: setTelemetry,
            onPresignedExpired: () =>
              refreshUploadUrlsForTransfer(initData.transfer_uuid),
            onProgress: ({ completedChunks, totalChunks }) => {
              setProgress({
                completedChunks,
                totalChunks,
                statusMessage: `Locking & uploading parts (${completedChunks}/${totalChunks})...`,
              });
            },
          });
        } catch (uploadErr) {
          if (uploadErr instanceof TransferCancelledError) {
            setCanResumeUpload(false);
            throw uploadErr;
          }
          pendingResumeRef.current = {
            transferUuid: initData.transfer_uuid,
            chunkSource,
            chunkCount,
            mtkCopy: new Uint8Array(0),
            payloadKey: subkeys.payloadKey,
            encryptedMetadata: new Uint8Array(encryptedMetadata),
            encryptedOutboundLabel: encryptedContactLabel ?? null,
            expiresAt: initData.expires_at,
            burnAfterView: params.burnAfterView,
            pinProtected: false,
            isSplitKeyEmail: false,
            recipientEmail: params.matchedContact.email,
            contactDrop: {
              recipientEmail: params.matchedContact.email,
              ephemeralPublicKey: encodeBase64Url(wrapped.ephemeralPublicKey),
              wrappedMtk: encodeBase64Url(wrapped.wrappedMtk),
              recipientKeyVersion: params.matchedContact.keyVersion,
              encryptedMetadata: encodeBase64Url(encryptedMetadata),
              ...(encryptedContactLabel
                ? { encryptedSenderLabel: encryptedContactLabel }
                : {}),
            },
          };
          setCanResumeUpload(true);
          throw uploadErr;
        } finally {
          contactController.dispose();
          if (uploadControllerRef.current === contactController) {
            uploadControllerRef.current = null;
          }
        }

        if (secretBytes) secretBytes.fill(0);

        setPendingUndo({
          kind: "contact_drop",
          transferUuid: initData.transfer_uuid,
          recipientEmail: params.matchedContact.email,
          ephemeralPublicKey: encodeBase64Url(wrapped.ephemeralPublicKey),
          wrappedMtk: encodeBase64Url(wrapped.wrappedMtk),
          recipientKeyVersion: params.matchedContact.keyVersion,
          encryptedMetadata: encodeBase64Url(encryptedMetadata),
          ...(encryptedContactLabel
            ? { encryptedSenderLabel: encryptedContactLabel }
            : {}),
          expiresAt: initData.expires_at,
          burnAfterView: params.burnAfterView,
        });
        setUndoSecondsLeft(UNDO_SEND_SECONDS);
        params.onSuccessCleanup();
        setProgress(null);
        return;
      }

      const isSplitKeyEmail = params.deliveryChannel === "email";

      let pinSaltB64: string | undefined;
      let pinAuthVerifierB64: string | undefined;
      if (params.effectivePinEnabled) {
        if (params.pinInput.length < 6) {
          throw new Error("Passcode must be at least 6 characters.");
        }
        const pinSalt = generatePinSalt();
        const splitPin = await deriveSplitPinKeys(params.pinInput, pinSalt);
        pinKey = splitPin.pinKey;
        pinSaltB64 = encodeBase64Url(pinSalt);
        pinAuthVerifierB64 = encodeBase64Url(splitPin.pinAuthVerifier);
      }

      if (isSplitKeyEmail) {
        serverKeyShare = generateServerKeyShare();
      }

      setProgress({
        completedChunks: 0,
        totalChunks: Math.max(1, chunkCount),
        statusMessage: isSplitKeyEmail
          ? "Preparing email-verified upload..."
          : "Preparing encrypted upload...",
      });

      setUpgradeNotice(null);
      const effectiveMaxDownloads = params.burnAfterView ? 1 : params.maxDownloads;
      const availableAtIso =
        params.availableAtLocal.trim().length > 0 &&
        Number.isFinite(Date.parse(params.availableAtLocal))
          ? new Date(params.availableAtLocal).toISOString()
          : null;

      const initRes = await fetch("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: chunkCount,
          total_size_bytes: totalSizeBytes,
          ttl_seconds: params.ttlSeconds,
          burn_after_view: params.burnAfterView,
          ...(params.selectedMatterId
            ? { matter_id: params.selectedMatterId }
            : {}),
          ...(params.selectedOrganizationId
            ? { organization_id: params.selectedOrganizationId }
            : {}),
          ...(effectiveMaxDownloads !== null
            ? { max_downloads: effectiveMaxDownloads }
            : {}),
          ...(availableAtIso ? { available_at: availableAtIso } : {}),
          delivery_mode: isSplitKeyEmail ? "split_key_email" : "magic_link",
          ...(isSplitKeyEmail && serverKeyShare
            ? {
                server_key_share: encodeBase64Url(serverKeyShare),
                recipient_email: params.normalizedEmail,
              }
            : {}),
          ...(pinSaltB64 && pinAuthVerifierB64
            ? {
                pin_salt: pinSaltB64,
                pin_auth_verifier: pinAuthVerifierB64,
              }
            : {}),
          require_attestation: params.requireAttestation,
          ...(params.requireAttestation && params.requiredAttestationCount > 1
            ? { required_attestation_count: params.requiredAttestationCount }
            : {}),
          ...(params.effectiveWatermarkPreview
            ? { watermark_preview: true }
            : {}),
          ...(params.requireFenceView ? { require_fence_view: true } : {}),
          ...(params.reminderOffsetHours !== "" && params.reminderEmail.trim()
            ? {
                reminder_offset_hours: Number(params.reminderOffsetHours),
                reminder_email: params.reminderEmail.trim(),
              }
            : {}),
        }),
      });

      if (!initRes.ok) {
        const errPayload = (await initRes.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        if (
          initRes.status === 403 &&
          errPayload?.error === "PLAN_UPGRADE_REQUIRED"
        ) {
          const msg =
            errPayload.message ??
            "This transfer exceeds your current plan limits. Upgrade in Billing & Plan to continue.";
          setUpgradeNotice(msg);
          throw new Error(msg);
        }
        throw new Error(
          errPayload?.error ?? "Failed to initialize transfer on server.",
        );
      }

      const initData = (await initRes.json()) as InitResponse;
      if (initData.upload_urls.length !== chunkCount) {
        throw new Error("Server returned an unexpected number of upload URLs.");
      }

      mtk = generateMasterTransferKey();
      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        initData.transfer_uuid,
        pinKey ?? undefined,
        serverKeyShare ?? undefined,
      );

      const encryptedMetadata = await encryptMetadata(
        metadata,
        metadataKey,
        initData.transfer_uuid,
      );

      const encryptedOutboundLabel = await buildOptionalEncryptedLabel(
        initData.transfer_uuid,
        params,
      );

      const mtkCopy = new Uint8Array(mtk.byteLength);
      mtkCopy.set(mtk);

      uploadControllerRef.current?.dispose();
      const uploadController = new TransferController({
        attachWindowListeners: true,
      });
      uploadControllerRef.current = uploadController;
      completedIndicesRef.current = new Set();
      setTelemetry(null);

      try {
        await uploadEncryptedChunksParallel({
          source: chunkSource,
          payloadKey,
          transferUuid: initData.transfer_uuid,
          chunkCount,
          uploadUrls: initData.upload_urls,
          completedIndices: completedIndicesRef.current,
          controller: uploadController,
          onTelemetry: setTelemetry,
          onPresignedExpired: () =>
            refreshUploadUrlsForTransfer(initData.transfer_uuid),
          onProgress: ({ completedChunks, totalChunks }) => {
            setProgress({
              completedChunks,
              totalChunks,
              statusMessage: `Locking & uploading parts (${completedChunks}/${totalChunks})...`,
            });
          },
        });
      } catch (uploadErr) {
        if (uploadErr instanceof TransferCancelledError) {
          mtkCopy.fill(0);
          setCanResumeUpload(false);
          throw uploadErr;
        }
        pendingResumeRef.current = {
          transferUuid: initData.transfer_uuid,
          chunkSource,
          chunkCount,
          mtkCopy,
          payloadKey,
          encryptedMetadata: new Uint8Array(encryptedMetadata),
          encryptedOutboundLabel: encryptedOutboundLabel ?? null,
          expiresAt: initData.expires_at,
          burnAfterView: params.burnAfterView,
          pinProtected: params.effectivePinEnabled,
          isSplitKeyEmail,
          recipientEmail: params.normalizedEmail,
        };
        setCanResumeUpload(true);
        throw uploadErr;
      } finally {
        uploadController.dispose();
        if (uploadControllerRef.current === uploadController) {
          uploadControllerRef.current = null;
        }
      }

      mtkCopy.fill(0);

      const completeRes = await fetch(
        `/api/transfers/${initData.transfer_uuid}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: encodeBase64Url(encryptedMetadata),
            ...(encryptedOutboundLabel
              ? { encrypted_sender_label: encryptedOutboundLabel }
              : {}),
          }),
        },
      );

      if (!completeRes.ok) {
        const errPayload = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errPayload?.error ?? "Failed to finalize encrypted transfer.",
        );
      }

      const encodedMtk = encodeMasterTransferKey(mtk);
      if (secretBytes) secretBytes.fill(0);

      if (isSplitKeyEmail) {
        setPendingUndo({
          kind: "split_key_email",
          transferUuid: initData.transfer_uuid,
          recipientEmail: params.normalizedEmail,
          keyABase64Url: encodedMtk,
          expiresAt: initData.expires_at,
          burnAfterView: params.burnAfterView,
          pinProtected: params.effectivePinEnabled,
        });
        setUndoSecondsLeft(UNDO_SEND_SECONDS);
      } else {
        const shareUrl = `${window.location.origin}/d/${initData.transfer_uuid}#${encodedMtk}`;
        setCompleted({
          channel: "magic_link",
          shareUrl,
          transferUuid: initData.transfer_uuid,
          expiresAt: initData.expires_at,
          burnAfterView: params.burnAfterView,
          pinProtected: params.effectivePinEnabled,
        });
      }

      params.onSuccessCleanup();
      setProgress(null);
      setTelemetry(null);
    } catch (error) {
      const message =
        error instanceof TransferCancelledError
          ? "Upload canceled. No encryption key was shared."
          : error instanceof Error
            ? error.message
            : "Unexpected encryption or upload error.";
      setErrorMessage(message);
      setProgress(null);
      setTelemetry(null);
    } finally {
      if (mtk) mtk.fill(0);
      if (serverKeyShare) serverKeyShare.fill(0);
      if (pinKey) pinKey.fill(0);
      setIsSubmitting(false);
    }
  }

  async function handleResumeFailedUpload(onResumedCleanup: () => void) {
    const resume = pendingResumeRef.current;
    if (!resume || isSubmitting) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setProgress({
      completedChunks: 0,
      totalChunks: resume.chunkCount,
      statusMessage: "Checking uploaded parts...",
    });

    try {
      const resumeRes = await fetch(
        `/api/transfers/${resume.transferUuid}/resume`,
        { method: "POST" },
      );
      if (!resumeRes.ok) {
        const err = (await resumeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Unable to resume pending transfer.");
      }

      const resumeData = (await resumeRes.json()) as {
        uploaded_chunks: number[];
        upload_urls: Record<number, string>;
      };

      const skipSet = new Set<number>([
        ...completedIndicesRef.current,
        ...resumeData.uploaded_chunks,
      ]);
      completedIndicesRef.current = skipSet;

      uploadControllerRef.current?.dispose();
      const resumeController = new TransferController({
        attachWindowListeners: true,
      });
      uploadControllerRef.current = resumeController;
      setTelemetry(null);

      try {
        await uploadEncryptedChunksParallel({
          source: resume.chunkSource,
          payloadKey: resume.payloadKey,
          transferUuid: resume.transferUuid,
          chunkCount: resume.chunkCount,
          uploadUrls: resumeData.upload_urls,
          skipChunkIndices: skipSet,
          completedIndices: completedIndicesRef.current,
          controller: resumeController,
          onTelemetry: setTelemetry,
          onPresignedExpired: () =>
            refreshUploadUrlsForTransfer(resume.transferUuid),
          onProgress: ({ completedChunks, totalChunks }) => {
            setProgress({
              completedChunks,
              totalChunks,
              statusMessage: `Resuming upload (${completedChunks}/${totalChunks})...`,
            });
          },
        });
      } finally {
        resumeController.dispose();
        if (uploadControllerRef.current === resumeController) {
          uploadControllerRef.current = null;
        }
      }

      if (resume.contactDrop) {
        pendingResumeRef.current = null;
        setCanResumeUpload(false);
        setPendingUndo({
          kind: "contact_drop",
          transferUuid: resume.transferUuid,
          recipientEmail: resume.contactDrop.recipientEmail,
          ephemeralPublicKey: resume.contactDrop.ephemeralPublicKey,
          wrappedMtk: resume.contactDrop.wrappedMtk,
          recipientKeyVersion: resume.contactDrop.recipientKeyVersion,
          encryptedMetadata: resume.contactDrop.encryptedMetadata,
          ...(resume.contactDrop.encryptedSenderLabel
            ? { encryptedSenderLabel: resume.contactDrop.encryptedSenderLabel }
            : {}),
          expiresAt: resume.expiresAt,
          burnAfterView: resume.burnAfterView,
        });
        setUndoSecondsLeft(UNDO_SEND_SECONDS);
        onResumedCleanup();
        setProgress(null);
        setTelemetry(null);
        return;
      }

      const completeRes = await fetch(
        `/api/transfers/${resume.transferUuid}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: encodeBase64Url(resume.encryptedMetadata),
            ...(resume.encryptedOutboundLabel
              ? { encrypted_sender_label: resume.encryptedOutboundLabel }
              : {}),
          }),
        },
      );
      if (!completeRes.ok) {
        const err = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to finalize resumed transfer.");
      }

      const encodedMtk = encodeMasterTransferKey(resume.mtkCopy);
      resume.mtkCopy.fill(0);
      pendingResumeRef.current = null;
      setCanResumeUpload(false);

      if (resume.isSplitKeyEmail) {
        setPendingUndo({
          kind: "split_key_email",
          transferUuid: resume.transferUuid,
          recipientEmail: resume.recipientEmail,
          keyABase64Url: encodedMtk,
          expiresAt: resume.expiresAt,
          burnAfterView: resume.burnAfterView,
          pinProtected: resume.pinProtected,
        });
        setUndoSecondsLeft(UNDO_SEND_SECONDS);
      } else {
        setCompleted({
          channel: "magic_link",
          shareUrl: `${window.location.origin}/d/${resume.transferUuid}#${encodedMtk}`,
          transferUuid: resume.transferUuid,
          expiresAt: resume.expiresAt,
          burnAfterView: resume.burnAfterView,
          pinProtected: resume.pinProtected,
        });
      }

      onResumedCleanup();
      setProgress(null);
      setTelemetry(null);
    } catch (err) {
      if (err instanceof TransferCancelledError) {
        resume.mtkCopy.fill(0);
        pendingResumeRef.current = null;
        setCanResumeUpload(false);
        setErrorMessage("Upload canceled. No encryption key was shared.");
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : "Resume upload failed.",
        );
      }
      setProgress(null);
      setTelemetry(null);
    } finally {
      setIsSubmitting(false);
    }
  }

  function resetSubmissionState() {
    setProgress(null);
    setTelemetry(null);
    setErrorMessage(null);
    setUpgradeNotice(null);
    setPendingUndo(null);
    setUndoSecondsLeft(UNDO_SEND_SECONDS);
    setEmailError(null);
    setCompleted(null);
  }

  return {
    isSubmitting,
    progress,
    telemetry,
    errorMessage,
    setErrorMessage,
    upgradeNotice,
    setUpgradeNotice,
    canResumeUpload,
    pendingUndo,
    undoSecondsLeft,
    isDispatchingEmail,
    emailError,
    isCancelling,
    completed,
    dispatchPendingEmail,
    handleCancelAndBurnPending,
    handlePauseUpload,
    handleResumeUpload,
    handleCancelUpload,
    submitTransfer,
    handleResumeFailedUpload,
    resetSubmissionState,
  };
}
