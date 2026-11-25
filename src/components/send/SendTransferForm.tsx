"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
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
  TRANSFER_LABEL_MAX_CHARS,
  TRANSFER_MAX_TAGS,
  TRANSFER_NOTE_MAX_CHARS,
  type TransferMetadata,
  wrapMtkForRecipient,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

export interface AcceptedContactTarget {
  contactUserId: string;
  email: string;
  publicKey: string;
  keyVersion: number;
  fingerprintVerified: boolean;
}

type PayloadMode = "secret" | "file";
type DeliveryChannel = "magic_link" | "email";
type ExpirationPresetId = "24h" | "burn" | "1h" | "3d" | "7d";

interface ExpirationPreset {
  id: ExpirationPresetId;
  label: string;
  description: string;
  ttlSeconds: number;
  burnAfterView: boolean;
}

const EXPIRATION_PRESETS: readonly ExpirationPreset[] = [
  {
    id: "24h",
    label: "24 hours",
    description: "Default ephemeral window",
    ttlSeconds: 86400,
    burnAfterView: false,
  },
  {
    id: "burn",
    label: "Burn After Viewing",
    description: "1 reveal · expires at 7d if unopened",
    ttlSeconds: 604800,
    burnAfterView: true,
  },
  {
    id: "1h",
    label: "1 hour",
    description: "Short-lived handoff",
    ttlSeconds: 3600,
    burnAfterView: false,
  },
  {
    id: "3d",
    label: "3 days",
    description: "Extended client window",
    ttlSeconds: 259200,
    burnAfterView: false,
  },
  {
    id: "7d",
    label: "7 days",
    description: "Maximum allowed TTL",
    ttlSeconds: 604800,
    burnAfterView: false,
  },
];

const UNDO_SEND_SECONDS = 15;

interface InitResponse {
  transfer_uuid: string;
  expires_at: string;
  upload_urls: string[];
}

interface UploadProgress {
  completedChunks: number;
  totalChunks: number;
  statusMessage: string;
}

type PendingUndoSend =
  | {
      kind: "split_key_email";
      transferUuid: string;
      recipientEmail: string;
      keyABase64Url: string;
      expiresAt: string;
      burnAfterView: boolean;
      pinProtected: boolean;
    }
  | {
      kind: "contact_drop";
      transferUuid: string;
      recipientEmail: string;
      ephemeralPublicKey: string;
      wrappedMtk: string;
      recipientKeyVersion: number;
      encryptedMetadata: string;
      encryptedSenderLabel?: string;
      expiresAt: string;
      burnAfterView: boolean;
    };

type CompletedTransfer =
  | {
      channel: "magic_link";
      shareUrl: string;
      transferUuid: string;
      expiresAt: string;
      burnAfterView: boolean;
      pinProtected: boolean;
    }
  | {
      channel: "split_key_email" | "contact_drop";
      recipientEmail: string;
      transferUuid: string;
      expiresAt: string;
      burnAfterView: boolean;
      pinProtected: boolean;
      emailQueued?: boolean;
    };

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
}

interface SendTransferFormProps {
  acceptedContacts?: AcceptedContactTarget[];
  planTier?: PlanTier;
}

export function SendTransferForm({
  acceptedContacts = [],
  planTier = "free",
}: SendTransferFormProps) {
  const limits = getPlanLimits(planTier);
  const { userId, isUnlocked, canUnlockWithPassword, getKek, openUnlockModal } =
    useVaultKey();
  const dispatchInFlightRef = useRef(false);
  const pendingResumeRef = useRef<PendingResumeUpload | null>(null);

  const [mode, setMode] = useState<PayloadMode>("secret");
  const [deliveryChannel, setDeliveryChannel] =
    useState<DeliveryChannel>("magic_link");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [secretText, setSecretText] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [presetId, setPresetId] = useState<ExpirationPresetId>("24h");
  const [maxDownloads, setMaxDownloads] = useState<number | null>(null);
  const [availableAtLocal, setAvailableAtLocal] = useState("");
  const [pinEnabled, setPinEnabled] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [showPin, setShowPin] = useState(false);

  const [showLabelSection, setShowLabelSection] = useState(false);
  const [privateLabel, setPrivateLabel] = useState("");
  const [privateNote, setPrivateNote] = useState("");
  const [privateTagsInput, setPrivateTagsInput] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);
  const [canResumeUpload, setCanResumeUpload] = useState(false);

  useEffect(() => {
    const clearPendingResume = () => {
      if (pendingResumeRef.current) {
        pendingResumeRef.current.mtkCopy.fill(0);
        pendingResumeRef.current = null;
      }
    };
    window.addEventListener("pagehide", clearPendingResume);
    return () => {
      window.removeEventListener("pagehide", clearPendingResume);
    };
  }, []);

  const [pendingUndo, setPendingUndo] = useState<PendingUndoSend | null>(null);
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(UNDO_SEND_SECONDS);
  const [isDispatchingEmail, setIsDispatchingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  const [completed, setCompleted] = useState<CompletedTransfer | null>(null);
  const [copied, setCopied] = useState(false);

  const selectedPreset =
    EXPIRATION_PRESETS.find((preset) => preset.id === presetId) ??
    EXPIRATION_PRESETS[0]!;

  const normalizedEmail = recipientEmail.trim().toLowerCase();
  const matchedContact =
    deliveryChannel === "email" && normalizedEmail.length > 0
      ? (acceptedContacts.find(
          (c) => c.email.toLowerCase() === normalizedEmail,
        ) ?? null)
      : null;

  const isValidEmailInput =
    deliveryChannel !== "email" ||
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail);

  const effectivePinEnabled = pinEnabled && matchedContact === null;

  const secretBytesLength =
    mode === "secret" ? new TextEncoder().encode(secretText).byteLength : 0;
  const selectedBundleBytes = selectedFiles.reduce(
    (sum, file) => sum + file.size,
    0,
  );
  const activePayloadBytes =
    mode === "secret" ? secretBytesLength : selectedBundleBytes;
  const plannedChunks =
    mode === "file" && selectedFiles.length > 0
      ? calculateChunkCount(selectedBundleBytes)
      : mode === "secret" && secretBytesLength > 0
        ? calculateChunkCount(secretBytesLength)
        : 0;

  const maxUploadBytes = limits.maxTransferSizeBytes;

  const canSubmit =
    !isSubmitting &&
    (!effectivePinEnabled || pinInput.length >= 6) &&
    (deliveryChannel !== "email" ||
      (normalizedEmail.length > 0 && isValidEmailInput)) &&
    ((mode === "secret" && secretText.length > 0) ||
      (mode === "file" && selectedFiles.length > 0));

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
            data?.error ?? "Failed to dispatch Split-Key handoff email.",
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
            data?.error ?? "Failed to complete contact drop and notify recipient.",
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
          : "Email dispatch failed. You can retry or cancel and burn.",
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

  function handleReset() {
    setSecretText("");
    setSelectedFiles([]);
    setRecipientEmail("");
    setPinEnabled(false);
    setPinInput("");
    setShowPin(false);
    setShowLabelSection(false);
    setPrivateLabel("");
    setPrivateNote("");
    setPrivateTagsInput("");
    setProgress(null);
    setErrorMessage(null);
    setPendingUndo(null);
    setUndoSecondsLeft(UNDO_SEND_SECONDS);
    setEmailError(null);
    setCompleted(null);
    setCopied(false);
  }

  async function handleCopyLink() {
    if (!completed || completed.channel !== "magic_link") return;
    try {
      await navigator.clipboard.writeText(completed.shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMessage(
        "Clipboard access was blocked. Copy the magic link manually from the box above.",
      );
    }
  }

  async function handleCancelAndBurnPending() {
    if (!pendingUndo || isCancelling) return;
    setIsCancelling(true);
    setEmailError(null);
    try {
      const res = await fetch(`/api/transfers/${pendingUndo.transferUuid}/burn`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to cancel and burn transfer.");
      }

      setPendingUndo(null);
      setUndoSecondsLeft(UNDO_SEND_SECONDS);
      setErrorMessage(
        "Transfer canceled and permanently burned before sending email.",
      );
    } catch (error) {
      setEmailError(
        error instanceof Error
          ? error.message
          : "Could not cancel and burn transfer.",
      );
    } finally {
      setIsCancelling(false);
    }
  }

  async function buildOptionalEncryptedLabel(
    transferUuid: string,
  ): Promise<string | undefined> {
    const trimmedLabel = privateLabel.trim();
    if (!trimmedLabel) return undefined;
    const kek = getKek();
    if (!isUnlocked || !kek || !userId) {
      throw new Error(
        "Unlock your Vault keys before attaching a private dashboard label, or clear the label field to continue.",
      );
    }
    const tags = privateTagsInput
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, TRANSFER_MAX_TAGS);
    const encrypted = await encryptTransferLabel(
      {
        version: 1,
        label: trimmedLabel,
        ...(privateNote.trim() ? { note: privateNote.trim() } : {}),
        ...(tags.length > 0 ? { tags } : {}),
      },
      kek,
      transferUuid,
      userId,
    );
    return encodeBase64Url(encrypted);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setEmailError(null);
    setProgress({
      completedChunks: 0,
      totalChunks: Math.max(1, plannedChunks),
      statusMessage: effectivePinEnabled
        ? "Deriving 2FA PIN key locally..."
        : "Initializing encrypted transfer slot...",
    });

    let mtk: Uint8Array<ArrayBuffer> | null = null;
    let serverKeyShare: Uint8Array<ArrayBuffer> | null = null;
    let pinKey: Uint8Array<ArrayBuffer> | null = null;

    try {
      const secretBytes =
        mode === "secret" ? new TextEncoder().encode(secretText) : null;
      const totalSizeBytes =
        mode === "secret" ? secretBytes!.byteLength : selectedBundleBytes;

      let metadata: TransferMetadata;
      let chunkSource: ChunkByteSource;
      if (mode === "secret") {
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
      } else if (selectedFiles.length === 1) {
        const single = selectedFiles[0]!;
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
        metadata = buildBundleManifest(selectedFiles, CHUNK_SIZE_BYTES);
        chunkSource = fromBlobs(selectedFiles);
      }

      if (pendingResumeRef.current) {
        pendingResumeRef.current.mtkCopy.fill(0);
        pendingResumeRef.current = null;
      }
      setCanResumeUpload(false);

      const chunkCount = metadata.chunkCount;

      if (deliveryChannel === "email" && matchedContact !== null) {
        setProgress({
          completedChunks: 0,
          totalChunks: Math.max(1, chunkCount),
          statusMessage: "Initializing Verified Contact X25519 drop...",
        });

        setUpgradeNotice(null);
        const initRes = await fetch("/api/transfers/contact-drop/init", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient_id: matchedContact.contactUserId,
            chunk_count: chunkCount,
            total_size_bytes: totalSizeBytes,
            ttl_seconds: selectedPreset.ttlSeconds,
            burn_after_view: selectedPreset.burnAfterView,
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
            initData?.error ?? "Failed to initialize verified contact drop.",
          );
        }

        mtk = generateMasterTransferKey();
        const [wrapped, subkeys] = await Promise.all([
          wrapMtkForRecipient(
            mtk,
            decodeBase64Url(matchedContact.publicKey),
            initData.transfer_uuid,
          ),
          deriveTransferKeys(mtk, initData.transfer_uuid),
        ]);

        const encryptedMetadata = await encryptMetadata(
          metadata,
          subkeys.metadataKey,
          initData.transfer_uuid,
        );

        await uploadEncryptedChunksParallel({
          source: chunkSource,
          payloadKey: subkeys.payloadKey,
          transferUuid: initData.transfer_uuid,
          chunkCount,
          uploadUrls: initData.upload_urls,
          onProgress: ({ completedChunks, totalChunks }) => {
            setProgress({
              completedChunks,
              totalChunks,
              statusMessage: `Encrypting & uploading chunks (${completedChunks}/${totalChunks})...`,
            });
          },
        });

        if (secretBytes) secretBytes.fill(0);

        const encryptedContactLabel = await buildOptionalEncryptedLabel(
          initData.transfer_uuid,
        );

        setPendingUndo({
          kind: "contact_drop",
          transferUuid: initData.transfer_uuid,
          recipientEmail: matchedContact.email,
          ephemeralPublicKey: encodeBase64Url(wrapped.ephemeralPublicKey),
          wrappedMtk: encodeBase64Url(wrapped.wrappedMtk),
          recipientKeyVersion: matchedContact.keyVersion,
          encryptedMetadata: encodeBase64Url(encryptedMetadata),
          ...(encryptedContactLabel
            ? { encryptedSenderLabel: encryptedContactLabel }
            : {}),
          expiresAt: initData.expires_at,
          burnAfterView: selectedPreset.burnAfterView,
        });
        setUndoSecondsLeft(UNDO_SEND_SECONDS);
        setSecretText("");
        setSelectedFiles([]);
        setPrivateLabel("");
        setPrivateNote("");
        setPrivateTagsInput("");
        setShowLabelSection(false);
        setProgress(null);
        return;
      }

      // Outbound magic_link OR split_key_email
      const isSplitKeyEmail = deliveryChannel === "email";

      let pinSaltB64: string | undefined;
      let pinAuthVerifierB64: string | undefined;
      if (effectivePinEnabled) {
        if (pinInput.length < 6) {
          throw new Error("2FA PIN must be at least 6 characters.");
        }
        const pinSalt = generatePinSalt();
        const splitPin = await deriveSplitPinKeys(pinInput, pinSalt);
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
          ? "Initializing Two-Key Turn email slot..."
          : "Initializing encrypted transfer slot...",
      });

      setUpgradeNotice(null);
      const effectiveMaxDownloads = selectedPreset.burnAfterView
        ? 1
        : maxDownloads;
      const availableAtIso =
        availableAtLocal.trim().length > 0 &&
        Number.isFinite(Date.parse(availableAtLocal))
          ? new Date(availableAtLocal).toISOString()
          : null;
      const initRes = await fetch("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: chunkCount,
          total_size_bytes: totalSizeBytes,
          ttl_seconds: selectedPreset.ttlSeconds,
          burn_after_view: selectedPreset.burnAfterView,
          ...(effectiveMaxDownloads !== null
            ? { max_downloads: effectiveMaxDownloads }
            : {}),
          ...(availableAtIso ? { available_at: availableAtIso } : {}),
          delivery_mode: isSplitKeyEmail ? "split_key_email" : "magic_link",
          ...(isSplitKeyEmail && serverKeyShare
            ? {
                server_key_share: encodeBase64Url(serverKeyShare),
                recipient_email: normalizedEmail,
              }
            : {}),
          ...(pinSaltB64 && pinAuthVerifierB64
            ? {
                pin_salt: pinSaltB64,
                pin_auth_verifier: pinAuthVerifierB64,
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
      );

      const mtkCopy = new Uint8Array(mtk.byteLength);
      mtkCopy.set(mtk);

      try {
        await uploadEncryptedChunksParallel({
          source: chunkSource,
          payloadKey,
          transferUuid: initData.transfer_uuid,
          chunkCount,
          uploadUrls: initData.upload_urls,
          onProgress: ({ completedChunks, totalChunks }) => {
            setProgress({
              completedChunks,
              totalChunks,
              statusMessage: `Encrypting & uploading chunks (${completedChunks}/${totalChunks})...`,
            });
          },
        });
      } catch (uploadErr) {
        pendingResumeRef.current = {
          transferUuid: initData.transfer_uuid,
          chunkSource,
          chunkCount,
          mtkCopy,
          payloadKey,
          encryptedMetadata: new Uint8Array(encryptedMetadata),
          encryptedOutboundLabel: encryptedOutboundLabel ?? null,
          expiresAt: initData.expires_at,
          burnAfterView: selectedPreset.burnAfterView,
          pinProtected: effectivePinEnabled,
          isSplitKeyEmail,
          recipientEmail: normalizedEmail,
        };
        setCanResumeUpload(true);
        throw uploadErr;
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
          recipientEmail: normalizedEmail,
          keyABase64Url: encodedMtk,
          expiresAt: initData.expires_at,
          burnAfterView: selectedPreset.burnAfterView,
          pinProtected: effectivePinEnabled,
        });
        setUndoSecondsLeft(UNDO_SEND_SECONDS);
      } else {
        const shareUrl = `${window.location.origin}/d/${initData.transfer_uuid}#${encodedMtk}`;
        setCompleted({
          channel: "magic_link",
          shareUrl,
          transferUuid: initData.transfer_uuid,
          expiresAt: initData.expires_at,
          burnAfterView: selectedPreset.burnAfterView,
          pinProtected: effectivePinEnabled,
        });
      }

      setSecretText("");
      setSelectedFiles([]);
      setPinInput("");
      setPinEnabled(false);
      setShowPin(false);
      setPrivateLabel("");
      setPrivateNote("");
      setPrivateTagsInput("");
      setShowLabelSection(false);
      setProgress(null);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unexpected encryption or upload error.";
      setErrorMessage(message);
      setProgress(null);
    } finally {
      if (mtk) mtk.fill(0);
      if (serverKeyShare) serverKeyShare.fill(0);
      if (pinKey) pinKey.fill(0);
      setIsSubmitting(false);
    }
  }

  async function handleResumeFailedUpload() {
    const resume = pendingResumeRef.current;
    if (!resume || isSubmitting) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setProgress({
      completedChunks: 0,
      totalChunks: resume.chunkCount,
      statusMessage: "Checking persisted chunks on storage server...",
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

      await uploadEncryptedChunksParallel({
        source: resume.chunkSource,
        payloadKey: resume.payloadKey,
        transferUuid: resume.transferUuid,
        chunkCount: resume.chunkCount,
        uploadUrls: resumeData.upload_urls,
        skipChunkIndices: new Set(resumeData.uploaded_chunks),
        onProgress: ({ completedChunks, totalChunks }) => {
          setProgress({
            completedChunks,
            totalChunks,
            statusMessage: `Resuming upload (${completedChunks}/${totalChunks})...`,
          });
        },
      });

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

      setSecretText("");
      setSelectedFiles([]);
      setProgress(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Resume upload failed.",
      );
      setProgress(null);
    } finally {
      setIsSubmitting(false);
    }
  }

  if (pendingUndo) {
    return (
      <div className="rounded-lg border border-warning/40 bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
          <div>
            <p className="font-mono text-xs tracking-widest text-warning uppercase">
              Undo-Send Window Active
            </p>
            <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
              {isDispatchingEmail
                ? "Dispatching encrypted notification..."
                : `Sending to ${pendingUndo.recipientEmail} in ${undoSecondsLeft}s`}
            </h1>
          </div>
          <span className="rounded border border-warning/40 bg-warning/10 px-3 py-1 font-mono text-xs text-warning uppercase">
            {pendingUndo.kind === "contact_drop"
              ? "X25519 Contact Drop"
              : "Two-Key Turn Email"}
          </span>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-zinc-300">
          {pendingUndo.kind === "contact_drop"
            ? "Your encrypted payload is ready for delivery to your Verified Contact. Gateward will email a zero-key alert pointing to their inbox."
            : "Only KeyA (in the URL #fragment) leaves with the email. Gateward retains KeyB and requires a 6-digit recipient email code to unlock decryption."}
        </p>

        {emailError && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-danger/40 bg-danger/10 p-3.5 text-sm text-rose-200"
          >
            {emailError}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <button
            type="button"
            disabled={isDispatchingEmail || isCancelling}
            onClick={() => void handleCancelAndBurnPending()}
            className="rounded-md border border-danger/40 bg-danger/10 px-4 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger/20 disabled:opacity-40"
          >
            {isCancelling ? "Cancelling..." : "Cancel & Burn Transfer"}
          </button>

          <button
            type="button"
            disabled={isDispatchingEmail || isCancelling}
            onClick={() => void dispatchPendingEmail(pendingUndo)}
            className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
          >
            {isDispatchingEmail
              ? "Sending..."
              : emailError
                ? "Retry Email Send"
                : "Send Now"}
          </button>
        </div>
      </div>
    );
  }

  if (completed) {
    return (
      <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              {completed.channel === "magic_link"
                ? "Encrypted & Ready"
                : "Email Dispatched"}
            </p>
            <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
              {completed.channel === "magic_link"
                ? "Share your zero-knowledge link"
                : completed.channel === "contact_drop"
                  ? "Direct Contact Drop Delivered"
                  : completed.emailQueued
                    ? "Split-Key Handoff Queued for Retry"
                    : "Split-Key Handoff Email Sent"}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {completed.pinProtected && (
              <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning">
                2FA PIN PROTECTED
              </span>
            )}
            {completed.burnAfterView ? (
              <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning">
                BURN AFTER VIEWING
              </span>
            ) : (
              <span className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
                ACTIVE
              </span>
            )}
          </div>
        </div>

        {completed.channel === "magic_link" ? (
          <>
            <div className="mt-6">
              <label
                htmlFor="magic-link-output"
                className="block font-mono text-xs text-muted uppercase"
              >
                Magic Link (key stays in #fragment)
              </label>
              <div className="mt-2 flex flex-col gap-3 sm:flex-row">
                <input
                  id="magic-link-output"
                  type="text"
                  readOnly
                  value={completed.shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 font-mono text-xs text-zinc-100 focus:border-accent focus:outline-none sm:text-sm"
                />
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="shrink-0 rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                >
                  {copied ? "Copied" : "Copy Link"}
                </button>
              </div>
            </div>

            <div className="mt-5 rounded-md border border-warning/30 bg-warning/10 p-4 text-sm text-amber-200">
              Gateward does not store this link&apos;s decryption key. If you
              close this window before copying it, you will need to create a new
              transfer.
            </div>
          </>
        ) : (
          <div className="mt-6 rounded-md border border-accent/30 bg-accent/10 p-4 text-sm text-emerald-100">
            {completed.channel === "contact_drop" ? (
              <>
                Encrypted directly to{" "}
                <span className="font-mono font-semibold">
                  {completed.recipientEmail}
                </span>
                &apos;s X25519 identity key. A zero-key notification email was
                sent pointing them to{" "}
                <span className="font-mono">/app/contacts</span>.
              </>
            ) : (
              <>
                Handoff link sent to{" "}
                <span className="font-mono font-semibold">
                  {completed.recipientEmail}
                </span>
                . The email carries only <span className="font-mono">KeyA</span>
                ; Gateward withholds <span className="font-mono">KeyB</span>{" "}
                until they confirm a 6-digit email verification code.
              </>
            )}
          </div>
        )}

        {completed.pinProtected && (
          <div className="mt-3 rounded-md border border-accent/30 bg-accent/10 p-4 text-sm text-emerald-200">
            Share the 2FA PIN with your recipient via a{" "}
            <strong className="font-semibold">separate channel</strong> (e.g.,
            SMS or phone call). This transfer permanently auto-burns after 5
            failed PIN attempts.
          </div>
        )}

        <dl className="mt-6 grid gap-3 border-t border-border pt-5 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-mono text-muted uppercase">Transfer ID</dt>
            <dd className="mt-1 font-mono text-zinc-200">
              {completed.transferUuid}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-muted uppercase">Auto-Expires At</dt>
            <dd className="mt-1 font-mono text-zinc-200">
              {new Date(completed.expiresAt).toLocaleString()}
            </dd>
          </div>
        </dl>

        {errorMessage && (
          <p className="mt-4 text-sm text-danger" role="alert">
            {errorMessage}
          </p>
        )}

        <div className="mt-6 border-t border-border pt-5">
          <button
            type="button"
            onClick={handleReset}
            className="rounded-md border border-border bg-elevated px-4 py-2 text-sm font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-zinc-50"
          >
            Create Another Transfer
          </button>
        </div>
      </div>
    );
  }

  const progressPercent =
    progress && progress.totalChunks > 0
      ? Math.round((progress.completedChunks / progress.totalChunks) * 100)
      : 0;

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-lg border border-border bg-surface p-6 sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Client-Side AES-256-GCM
          </p>
          <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
            Create Encrypted Transfer
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Payload type"
          className="inline-flex rounded-md border border-border bg-canvas p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "secret"}
            disabled={isSubmitting}
            onClick={() => {
              setMode("secret");
              setErrorMessage(null);
            }}
            className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
              mode === "secret"
                ? "bg-elevated text-zinc-50"
                : "text-muted hover:text-zinc-200"
            }`}
          >
            Text Secret
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "file"}
            disabled={isSubmitting}
            onClick={() => {
              setMode("file");
              setErrorMessage(null);
            }}
            className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
              mode === "file"
                ? "bg-elevated text-zinc-50"
                : "text-muted hover:text-zinc-200"
            }`}
          >
            File Upload
          </button>
        </div>
      </div>

      <fieldset className="mt-6" disabled={isSubmitting}>
        <legend className="font-mono text-xs text-muted uppercase">
          Delivery Channel
        </legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => {
              setDeliveryChannel("magic_link");
              setErrorMessage(null);
            }}
            className={`rounded-md border px-4 py-3 text-left transition-colors ${
              deliveryChannel === "magic_link"
                ? "border-accent bg-accent/10 text-emerald-100"
                : "border-border bg-canvas text-zinc-300 hover:border-zinc-600"
            }`}
          >
            <div className="text-xs font-semibold">Copy Magic Link</div>
            <div className="mt-0.5 text-[11px] text-muted">
              Generate a #fragment URL to paste into Slack, SMS, or email
              yourself.
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setDeliveryChannel("email");
              setErrorMessage(null);
            }}
            className={`rounded-md border px-4 py-3 text-left transition-colors ${
              deliveryChannel === "email"
                ? "border-accent bg-accent/10 text-emerald-100"
                : "border-border bg-canvas text-zinc-300 hover:border-zinc-600"
            }`}
          >
            <div className="text-xs font-semibold">Send via Email</div>
            <div className="mt-0.5 text-[11px] text-muted">
              Two-Key Turn OTP for external recipients, or zero-key alert for
              Verified Contacts.
            </div>
          </button>
        </div>

        {deliveryChannel === "email" && (
          <div className="mt-4 rounded-md border border-border bg-canvas p-4">
            <label
              htmlFor="recipient-email-input"
              className="block font-mono text-xs text-muted uppercase"
            >
              Recipient Email Address
            </label>
            <input
              id="recipient-email-input"
              type="email"
              required
              value={recipientEmail}
              onChange={(e) => {
                setRecipientEmail(e.target.value);
                setErrorMessage(null);
              }}
              placeholder="client@company.com"
              className="mt-1.5 w-full rounded-md border border-border bg-surface px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />
            {matchedContact ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                  Verified Contact · X25519 Inbox Drop
                </span>
                <span className="text-zinc-400">
                  {matchedContact.fingerprintVerified
                    ? "Fingerprint verified. Zero keys will be emailed."
                    : "Accepted pairing (fingerprint unverified). Zero keys will be emailed."}
                </span>
              </div>
            ) : (
              normalizedEmail.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                    Split-Key Email Delivery
                  </span>
                  <span className="text-zinc-400">
                    Two-Key Turn: email sends KeyA; Gateward holds KeyB behind a
                    6-digit email OTP.
                  </span>
                </div>
              )
            )}
          </div>
        )}
      </fieldset>

      <div className="mt-6">
        {mode === "secret" ? (
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="secret-textarea"
                className="font-mono text-xs text-muted uppercase"
              >
                Secret / Password / API Key
              </label>
              <span className="font-mono text-xs text-muted">
                {formatBytes(secretBytesLength)}
              </span>
            </div>
            <textarea
              id="secret-textarea"
              rows={7}
              disabled={isSubmitting}
              value={secretText}
              onChange={(e) => {
                setSecretText(e.target.value);
                setErrorMessage(null);
              }}
              placeholder="Paste credentials, .env entries, or sensitive notes..."
              className="mt-2 w-full rounded-md border border-border bg-canvas p-3.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none disabled:opacity-60"
            />
          </div>
        ) : (
          <div className="space-y-2">
            <span className="block font-mono text-xs text-muted uppercase">
              Encrypted Files or Multi-File Bundle (5 MiB chunk streaming)
            </span>
            <MultiFileDropzone
              inputId="transfer-file-input"
              files={selectedFiles}
              maxTotalBytes={maxUploadBytes}
              maxFiles={limits.maxFilesPerBundle}
              disabled={isSubmitting}
              onChange={(nextFiles) => {
                setSelectedFiles(nextFiles);
                setErrorMessage(null);
                setUpgradeNotice(null);
              }}
              onValidationError={(msg) => setErrorMessage(msg)}
            />
          </div>
        )}
      </div>

      <fieldset className="mt-6" disabled={isSubmitting}>
        <legend className="font-mono text-xs text-muted uppercase">
          Self-Destruct Timer
        </legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-5">
          {EXPIRATION_PRESETS.map((preset) => {
            const active = preset.id === presetId;
            const requiresUpgrade =
              !preset.burnAfterView && preset.ttlSeconds > limits.maxTtlSeconds;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={requiresUpgrade}
                onClick={() => {
                  setPresetId(preset.id);
                  if (preset.burnAfterView) {
                    setMaxDownloads(1);
                  } else if (maxDownloads === 1) {
                    setMaxDownloads(null);
                  }
                  setUpgradeNotice(null);
                }}
                className={`rounded-md border px-3 py-2.5 text-left transition-colors ${
                  requiresUpgrade
                    ? "cursor-not-allowed border-border/60 bg-canvas/50 text-muted opacity-60"
                    : active
                      ? preset.burnAfterView
                        ? "border-warning bg-warning/10 text-amber-200"
                        : "border-accent bg-accent/10 text-emerald-200"
                      : "border-border bg-canvas text-zinc-300 hover:border-zinc-600"
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                  <span>{preset.label}</span>
                  {requiresUpgrade && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300 uppercase">
                      Pro
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] leading-tight text-muted">
                  {preset.description}
                </div>
              </button>
            );
          })}
        </div>
        {planTier === "free" && (
          <p className="mt-2 text-xs text-muted">
            Free plan allows up to 24h non-burn retention (Burn After Viewing
            7-day unopened window is always free).{" "}
            <Link
              href="/app/billing"
              className="text-accent underline-offset-2 hover:underline"
            >
              Upgrade to Pro for 3d / 7d timers
            </Link>
            .
          </p>
        )}
      </fieldset>

      {matchedContact === null && (
        <div className="mt-4 grid gap-4 rounded-md border border-border bg-canvas p-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="transfer-max-downloads"
              className="block font-mono text-xs text-muted uppercase"
            >
              Exact Download Budget (Optional)
            </label>
            <select
              id="transfer-max-downloads"
              disabled={isSubmitting}
              value={maxDownloads ?? ""}
              onChange={(e) => {
                const raw = e.target.value;
                const parsed = raw ? Number(raw) : null;
                setMaxDownloads(parsed);
                if (parsed === 1) {
                  setPresetId("burn");
                } else if (presetId === "burn") {
                  setPresetId("24h");
                }
              }}
              className="mt-1.5 w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-zinc-100 focus:border-accent focus:outline-none"
            >
              <option value="">Unlimited until timer expires</option>
              <option value="1">1 download (Burn After View)</option>
              <option value="2">2 downloads max</option>
              <option value="3">3 downloads max</option>
              <option value="5">5 downloads max</option>
              <option value="10">10 downloads max</option>
              <option value="25">25 downloads max</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="transfer-available-at"
              className="block font-mono text-xs text-muted uppercase"
            >
              Schedule Release / Embargo (Optional)
            </label>
            <input
              id="transfer-available-at"
              type="datetime-local"
              disabled={isSubmitting}
              value={availableAtLocal}
              onChange={(e) => setAvailableAtLocal(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border bg-surface px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-accent focus:outline-none"
            />
          </div>
        </div>
      )}

      {matchedContact === null && (
        <div className="mt-6 rounded-md border border-border bg-canvas p-4">
          <label className="flex items-center justify-between gap-4">
            <div>
              <span className="font-mono text-xs font-medium text-zinc-200 uppercase">
                Require 2FA PIN / Passcode (Optional)
              </span>
              <p className="mt-0.5 text-xs text-muted">
                Binds payload encryption to an out-of-band PIN and auto-burns
                after 5 failed attempts.
              </p>
            </div>
            <input
              type="checkbox"
              disabled={isSubmitting}
              checked={pinEnabled}
              onChange={(e) => {
                setPinEnabled(e.target.checked);
                if (!e.target.checked) {
                  setPinInput("");
                }
              }}
              className="h-4 w-4 rounded border-border bg-surface accent-accent"
            />
          </label>

          {pinEnabled && (
            <div className="mt-4 border-t border-border pt-4">
              <label
                htmlFor="transfer-pin-input"
                className="block font-mono text-xs text-muted uppercase"
              >
                2FA PIN (minimum 6 characters)
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="transfer-pin-input"
                  type={showPin ? "text" : "password"}
                  autoComplete="off"
                  minLength={6}
                  disabled={isSubmitting}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Enter 6+ digit PIN or passcode"
                  className="w-full rounded-md border border-border bg-surface px-3.5 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  className="shrink-0 rounded-md border border-border bg-elevated px-3 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-500"
                >
                  {showPin ? "Hide" : "Show"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional KEK-Encrypted Private Dashboard Label */}
      <div className="mt-4 rounded-md border border-border bg-canvas p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-zinc-200">
              Private Dashboard Label (Zero-Knowledge)
            </p>
            <p className="text-[11px] text-muted">
              Encrypted with your account KEK for your own dashboard search—never visible to recipients or the server.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowLabelSection((prev) => !prev)}
            className="rounded border border-border bg-elevated px-2.5 py-1 font-mono text-[11px] text-zinc-200 hover:border-accent/60 hover:text-accent"
          >
            {showLabelSection ? "Hide Label" : "+ Add Label"}
          </button>
        </div>

        {showLabelSection && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            {!isUnlocked ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-warning/30 bg-warning/10 p-3">
                <p className="text-xs text-amber-200">
                  Unlock your Vault in RAM to attach a KEK-encrypted label, or send without one.
                </p>
                <button
                  type="button"
                  disabled={!canUnlockWithPassword}
                  onClick={openUnlockModal}
                  className="rounded bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                >
                  Unlock Vault
                </button>
              </div>
            ) : (
              <>
                <div>
                  <label
                    htmlFor="transfer-private-label"
                    className="block font-mono text-xs text-muted uppercase"
                  >
                    Private Label
                  </label>
                  <input
                    id="transfer-private-label"
                    type="text"
                    maxLength={TRANSFER_LABEL_MAX_CHARS}
                    disabled={isSubmitting}
                    value={privateLabel}
                    onChange={(e) => setPrivateLabel(e.target.value)}
                    placeholder="e.g., Acme Corp Q4 Tax Package"
                    className="mt-1.5 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="transfer-private-tags"
                      className="block font-mono text-xs text-muted uppercase"
                    >
                      Tags (comma-separated, max {TRANSFER_MAX_TAGS})
                    </label>
                    <input
                      id="transfer-private-tags"
                      type="text"
                      disabled={isSubmitting}
                      value={privateTagsInput}
                      onChange={(e) => setPrivateTagsInput(e.target.value)}
                      placeholder="finance, q4, acme"
                      className="mt-1.5 w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="transfer-private-note"
                      className="block font-mono text-xs text-muted uppercase"
                    >
                      Private Note (optional)
                    </label>
                    <input
                      id="transfer-private-note"
                      type="text"
                      maxLength={TRANSFER_NOTE_MAX_CHARS}
                      disabled={isSubmitting}
                      value={privateNote}
                      onChange={(e) => setPrivateNote(e.target.value)}
                      placeholder="Sent to CFO for review"
                      className="mt-1.5 w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {progress && (
        <div
          className="mt-6 rounded-md border border-border bg-canvas p-4"
          aria-live="polite"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-200">
              {progress.statusMessage}
            </span>
            <span className="font-mono text-accent">{progressPercent}%</span>
          </div>
          <progress
            value={progressPercent}
            max={100}
            aria-label={progress.statusMessage}
            className="gw-progress mt-2.5 block"
          />
        </div>
      )}

      {upgradeNotice ? (
        <div
          role="alert"
          className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-sm text-amber-200"
        >
          <span>{upgradeNotice}</span>
          <Link
            href="/app/billing"
            className="rounded-md bg-accent px-3 py-1.5 font-mono text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            Upgrade Plan
          </Link>
        </div>
      ) : (
        errorMessage && (
          <div
            role="alert"
            className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/40 bg-danger/10 p-3.5 text-sm text-rose-200"
          >
            <span>{errorMessage}</span>
            {canResumeUpload && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleResumeFailedUpload()}
                className="rounded-md bg-accent px-3 py-1.5 font-mono text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
              >
                Resume Failed Upload
              </button>
            )}
          </div>
        )
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
        <span className="font-mono text-xs text-muted">
          {plannedChunks > 0
            ? `${formatBytes(activePayloadBytes)} · ${plannedChunks} ${plannedChunks === 1 ? "chunk" : "chunks"}`
            : "Ready for local encryption"}
        </span>
        <button
          type="submit"
          disabled={!canSubmit}
          className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isSubmitting
            ? "Encrypting & Uploading..."
            : deliveryChannel === "email"
              ? matchedContact
                ? "Encrypt & Queue Contact Drop"
                : "Encrypt & Queue Split-Key Email"
              : "Encrypt & Create Link"}
        </button>
      </div>
    </form>
  );
}
