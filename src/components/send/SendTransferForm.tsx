"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { PiiPreflightBanner } from "@/components/send/PiiPreflightBanner";
import { SendCompletedCard } from "@/components/send/SendCompletedCard";
import { SendPayloadComposer } from "@/components/send/SendPayloadComposer";
import { SendSecurityPolicyCard } from "@/components/send/SendSecurityPolicyCard";
import { SendUndoBanner } from "@/components/send/SendUndoBanner";
import {
  type AcceptedContactTarget,
  type CompletedTransfer,
  type DeliveryChannel,
  EXPIRATION_PRESETS,
  type ExpirationPresetId,
  type PayloadMode,
  type PendingUndoSend,
  UNDO_SEND_SECONDS,
} from "@/components/send/types";
import {
  AlertBanner,
  Button,
  buttonStyles,
  Card,
  ProgressBar,
  SectionHeader,
  Select,
} from "@/components/ui";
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
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import {
  decryptAccessibleMatterLabels,
  formatMatterOptionLabel,
} from "@/lib/matters/client";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";
import { formatBytes } from "@/lib/transfers/format";
import {
  maskPiiInText,
  type PiiFilesScanSummary,
  scanFilesForPii,
  scanTextForPii,
} from "@/lib/privacy/pii-scanner";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

export type { AcceptedContactTarget };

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
  initialMatters?: readonly MatterListItem[];
  initialTemplates?: readonly RequestTemplateItem[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialTemplateId?: string | null;
  initialMatterId?: string | null;
  planTier?: PlanTier;
}

function mapTemplateToPresetId(
  ttlSeconds: number,
  burnAfterView: boolean,
  maxPlanTtlSeconds: number,
): ExpirationPresetId {
  if (burnAfterView) return "burn";
  const capped = Math.min(ttlSeconds, maxPlanTtlSeconds);
  if (capped <= 3600) return "1h";
  if (capped <= 86400) return "24h";
  if (capped <= 259200) return "3d";
  return "7d";
}

export function SendTransferForm({
  acceptedContacts = [],
  initialMatters = [],
  initialTemplates = [],
  policiesSummary,
  initialTemplateId = null,
  initialMatterId = null,
  planTier = "free",
}: SendTransferFormProps) {
  const limits = getPlanLimits(planTier);
  const {
    userId,
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    getKek,
    getPrivateKey,
    openUnlockModal,
  } = useVaultKey();
  const dispatchInFlightRef = useRef(false);
  const pendingResumeRef = useRef<PendingResumeUpload | null>(null);

  const matchedInitMatter = initialMatterId
    ? initialMatters.find(
        (m) => m.id === initialMatterId && m.status === "active",
      ) ?? null
    : null;
  const matchedInitTemplate = initialTemplateId
    ? initialTemplates.find((t) => t.id === initialTemplateId) ?? null
    : null;
  const initOrgId =
    matchedInitMatter?.organization_id ??
    matchedInitTemplate?.organization_id ??
    null;
  const initPolicy =
    (initOrgId
      ? policiesSummary?.byOrgId[initOrgId]
      : policiesSummary?.personalPolicy) ?? null;
  const initClamped = matchedInitTemplate
    ? clampTemplateDefaultsWithPolicy(matchedInitTemplate, initPolicy)
    : null;

  const [selectedMatterId, setSelectedMatterId] = useState<string>(
    matchedInitMatter?.id ?? "",
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    matchedInitTemplate?.id ?? "",
  );
  const [policyClampedNotice, setPolicyClampedNotice] = useState<string | null>(
    initClamped?.clampedByPolicy
      ? "Organization security policy overrode weaker template defaults (e.g., mandatory 2FA PIN, Burn After View, or TTL cap)."
      : null,
  );
  const [decryptedMattersById, setDecryptedMattersById] = useState<
    Record<string, import("@/lib/crypto").MatterMetadataPayload>
  >({});

  const [mode, setMode] = useState<PayloadMode>("secret");
  const [deliveryChannel, setDeliveryChannel] = useState<DeliveryChannel>(
    initPolicy?.requireSplitKeyEmail ? "email" : "magic_link",
  );
  const [recipientEmail, setRecipientEmail] = useState("");
  const [secretText, setSecretText] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [presetId, setPresetId] = useState<ExpirationPresetId>(
    initClamped
      ? mapTemplateToPresetId(
          initClamped.ttlSeconds,
          initClamped.burnAfterView,
          limits.maxTtlSeconds,
        )
      : initPolicy?.forceBurnAfterView
        ? "burn"
        : initPolicy?.maxTtlSeconds && initPolicy.maxTtlSeconds < 86400
          ? mapTemplateToPresetId(
              initPolicy.maxTtlSeconds,
              false,
              limits.maxTtlSeconds,
            )
          : "24h",
  );
  const [maxDownloads, setMaxDownloads] = useState<number | null>(
    initClamped?.burnAfterView
      ? 1
      : (initClamped?.maxDownloads ??
          (initPolicy?.forceBurnAfterView ? 1 : null)),
  );
  const [availableAtLocal, setAvailableAtLocal] = useState("");
  const [pinEnabled, setPinEnabled] = useState<boolean>(
    Boolean(initClamped?.requirePin || initPolicy?.requirePin),
  );
  const [pinInput, setPinInput] = useState("");
  const [requireAttestation, setRequireAttestation] = useState<boolean>(
    Boolean(initClamped?.requireAttestation),
  );
  const [requiredAttestationCount, setRequiredAttestationCount] = useState<number>(
    initClamped?.requiredAttestationCount ?? 1,
  );
  const [watermarkPreview, setWatermarkPreview] = useState<boolean>(
    Boolean(initClamped?.watermarkPreview || initPolicy?.enforceWatermarkPreview),
  );
  const [filePiiSummary, setFilePiiSummary] = useState<PiiFilesScanSummary | null>(null);
  const [dismissedPiiSig, setDismissedPiiSig] = useState<string | null>(null);
  const [reminderOffsetHours, setReminderOffsetHours] = useState<
    "" | "6" | "24"
  >("");
  const [reminderEmail, setReminderEmail] = useState("");

  useEffect(() => {
    if (!isUnlocked || !userId || initialMatters.length === 0) return;
    let cancelled = false;
    const kek = getKek();
    (async () => {
      const next = await decryptAccessibleMatterLabels({
        matters: initialMatters,
        userId,
        kek,
        getPrivateKey,
      });
      if (!cancelled) {
        setDecryptedMattersById(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, userId, initialMatters, getKek, getPrivateKey]);

  const effectiveDecryptedMatters = isUnlocked ? decryptedMattersById : {};
  const selectedMatter = selectedMatterId
    ? initialMatters.find((m) => m.id === selectedMatterId) ?? null
    : null;

  function applySendTemplate(tplId: string) {
    setSelectedTemplateId(tplId);
    const tpl = initialTemplates.find((t) => t.id === tplId) ?? null;
    if (!tpl) {
      setPolicyClampedNotice(null);
      return;
    }
    const targetOrgId =
      selectedMatter?.organization_id ?? tpl.organization_id ?? null;
    const effectivePol =
      (targetOrgId
        ? policiesSummary?.byOrgId[targetOrgId]
        : policiesSummary?.personalPolicy) ?? null;
    const clamped = clampTemplateDefaultsWithPolicy(tpl, effectivePol);
    setPresetId(
      mapTemplateToPresetId(
        clamped.ttlSeconds,
        clamped.burnAfterView,
        limits.maxTtlSeconds,
      ),
    );
    setMaxDownloads(clamped.burnAfterView ? 1 : clamped.maxDownloads);
    setPinEnabled(clamped.requirePin);
    setRequireAttestation(clamped.requireAttestation);
    setRequiredAttestationCount(clamped.requiredAttestationCount);
    setWatermarkPreview(clamped.watermarkPreview);
    if (
      reminderOffsetHours &&
      clamped.ttlSeconds <= Number(reminderOffsetHours) * 3600
    ) {
      setReminderOffsetHours("");
      setReminderEmail("");
    }
    if (effectivePol?.requireSplitKeyEmail) {
      setDeliveryChannel("email");
    }
    setPolicyClampedNotice(
      clamped.clampedByPolicy
        ? "Organization security policy overrode weaker template defaults (e.g., mandatory 2FA PIN, Burn After View, or TTL cap)."
        : null,
    );
  }

  const activeTransferOrgId = selectedMatter?.organization_id ?? null;
  const activeSendPolicy =
    (activeTransferOrgId
      ? policiesSummary?.byOrgId[activeTransferOrgId]
      : policiesSummary?.personalPolicy) ?? null;
  const policyEnforcesWatermark = Boolean(
    activeSendPolicy?.enforceWatermarkPreview,
  );
  const effectiveWatermarkPreview = policyEnforcesWatermark || watermarkPreview;

  const secretPiiSummary = useMemo(
    () =>
      mode === "secret" && secretText.length > 0
        ? scanTextForPii(secretText)
        : null,
    [mode, secretText],
  );

  useEffect(() => {
    if (mode !== "file" || selectedFiles.length === 0) return undefined;
    let cancelled = false;
    void scanFilesForPii(selectedFiles).then((summary) => {
      if (!cancelled) {
        setFilePiiSummary(summary);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedFiles]);

  const activeFilePiiSummary =
    mode === "file" && selectedFiles.length > 0 ? filePiiSummary : null;
  const activePiiSummary =
    mode === "secret" ? secretPiiSummary : activeFilePiiSummary;
  const activePiiSignature =
    activePiiSummary && activePiiSummary.totalCount > 0
      ? mode === "secret"
        ? `secret:${activePiiSummary.totalCount}:${secretText.length}:${Object.values(activePiiSummary.byCategory).join(",")}`
        : `files:${activePiiSummary.totalCount}:${selectedFiles.map((f) => `${f.name}:${f.size}`).join("|")}`
      : null;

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
    (reminderOffsetHours === "" ||
      matchedContact !== null ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reminderEmail.trim())) &&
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
            data?.error ??
              "Failed to complete contact drop and notify recipient.",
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
  }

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
          ...(selectedMatterId ? { matter_id: selectedMatterId } : {}),
          ...(selectedMatter?.organization_id
            ? { organization_id: selectedMatter.organization_id }
            : {}),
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
          require_attestation: requireAttestation,
          ...(requireAttestation && requiredAttestationCount > 1
            ? { required_attestation_count: requiredAttestationCount }
            : {}),
          ...(effectiveWatermarkPreview ? { watermark_preview: true } : {}),
          ...(reminderOffsetHours !== "" && reminderEmail.trim()
            ? {
                reminder_offset_hours: Number(reminderOffsetHours),
                reminder_email: reminderEmail.trim(),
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
      setRequireAttestation(false);
      setReminderOffsetHours("");
      setReminderEmail("");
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
      <SendUndoBanner
        pendingUndo={pendingUndo}
        undoSecondsLeft={undoSecondsLeft}
        isDispatchingEmail={isDispatchingEmail}
        isCancelling={isCancelling}
        emailError={emailError}
        onCancelAndBurn={() => void handleCancelAndBurnPending()}
        onDispatchNow={() => void dispatchPendingEmail(pendingUndo)}
      />
    );
  }

  if (completed) {
    return (
      <SendCompletedCard
        completed={completed}
        errorMessage={errorMessage}
        onReset={handleReset}
      />
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Client-Side AES-256-GCM"
        title="Create Encrypted Transfer"
        description="Plaintext secrets and 5 MiB file chunks are encrypted strictly inside your browser before touching storage."
        actions={
          <div
            role="tablist"
            aria-label="Payload type"
            className="inline-flex rounded-md border border-border bg-surface-subtle p-1"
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
              className={`cursor-pointer rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
                mode === "secret"
                  ? "bg-elevated text-fg shadow-xs ring-1 ring-border-strong"
                  : "text-muted hover:text-fg"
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
              className={`cursor-pointer rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
                mode === "file"
                  ? "bg-elevated text-fg shadow-xs ring-1 ring-border-strong"
                  : "text-muted hover:text-fg"
              }`}
            >
              File Upload
            </button>
          </div>
        }
      />

      <Card padding="lg">
        <form onSubmit={handleSubmit} className="space-y-6">
          {(initialTemplates.length > 0 || initialMatters.length > 0) && (
            <div className="space-y-3 rounded-md border border-border bg-surface-subtle p-4">
              {policyClampedNotice && (
                <AlertBanner variant="info">{policyClampedNotice}</AlertBanner>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                {initialTemplates.length > 0 && (
                  <Select
                    id="send-template-select"
                    label="Apply Request Template (Optional)"
                    disabled={isSubmitting}
                    value={selectedTemplateId}
                    onChange={(e) => applySendTemplate(e.target.value)}
                  >
                    <option value="">No template (custom transfer)</option>
                    {initialTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                        {tpl.organization_name
                          ? ` (${tpl.organization_name})`
                          : ""}
                      </option>
                    ))}
                  </Select>
                )}

                {initialMatters.length > 0 && (
                  <Select
                    id="send-matter-select"
                    label="Attach to Client Matter (Optional)"
                    disabled={isSubmitting}
                    value={selectedMatterId}
                    onChange={(e) => setSelectedMatterId(e.target.value)}
                  >
                    <option value="">Standalone Transfer (No Matter)</option>
                    {initialMatters
                      .filter((m) => m.status === "active")
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {formatMatterOptionLabel(m, effectiveDecryptedMatters)}
                        </option>
                      ))}
                  </Select>
                )}
              </div>
            </div>
          )}

          <SendPayloadComposer
            mode={mode}
            secretText={secretText}
            secretBytesLength={secretBytesLength}
            selectedFiles={selectedFiles}
            maxUploadBytes={maxUploadBytes}
            maxFilesPerBundle={limits.maxFilesPerBundle}
            isSubmitting={isSubmitting}
            showLabelSection={showLabelSection}
            privateLabel={privateLabel}
            privateTagsInput={privateTagsInput}
            privateNote={privateNote}
            isUnlocked={isUnlocked}
            canUnlockVault={canUnlockWithPassword || canUnlockWithPasskeyPrf}
            onSecretChange={(val) => {
              setSecretText(val);
              setErrorMessage(null);
            }}
            onFilesChange={(nextFiles) => {
              setSelectedFiles(nextFiles);
              setErrorMessage(null);
              setUpgradeNotice(null);
            }}
            onValidationError={(msg) => setErrorMessage(msg)}
            onToggleLabelSection={() => setShowLabelSection((prev) => !prev)}
            onPrivateLabelChange={setPrivateLabel}
            onPrivateTagsChange={setPrivateTagsInput}
            onPrivateNoteChange={setPrivateNote}
            onOpenUnlockModal={openUnlockModal}
          />

          {activePiiSummary &&
            activePiiSummary.hasFindings &&
            activePiiSignature &&
            dismissedPiiSig !== activePiiSignature && (
              <PiiPreflightBanner
                totalCount={activePiiSummary.totalCount}
                byCategory={activePiiSummary.byCategory}
                fileFindings={
                  mode === "file" && activeFilePiiSummary
                    ? activeFilePiiSummary.fileFindings
                    : []
                }
                canMaskText={mode === "secret"}
                needsSecurityHardening={!pinEnabled || !selectedPreset.burnAfterView}
                onHardenSecurity={() => {
                  setPinEnabled(true);
                  if (!(requireAttestation && requiredAttestationCount > 1)) {
                    setPresetId("burn");
                    setMaxDownloads(1);
                    setReminderOffsetHours("");
                    setReminderEmail("");
                  }
                }}
                onMaskText={() => {
                  const { maskedText } = maskPiiInText(secretText);
                  setSecretText(maskedText);
                  setDismissedPiiSig(null);
                }}
                onDismiss={() => setDismissedPiiSig(activePiiSignature)}
              />
            )}

          <div className="border-t border-border pt-6">
            <SendSecurityPolicyCard
              deliveryChannel={deliveryChannel}
              recipientEmail={recipientEmail}
              normalizedEmail={normalizedEmail}
              acceptedContacts={acceptedContacts}
              matchedContact={matchedContact}
              presetId={presetId}
              selectedTtlSeconds={selectedPreset.ttlSeconds}
              maxTtlSeconds={limits.maxTtlSeconds}
              planTier={planTier}
              maxDownloads={maxDownloads}
              availableAtLocal={availableAtLocal}
              pinEnabled={pinEnabled}
              pinInput={pinInput}
              requireAttestation={requireAttestation}
              requiredAttestationCount={requiredAttestationCount}
              watermarkPreview={watermarkPreview}
              policyEnforcesWatermark={policyEnforcesWatermark}
              reminderOffsetHours={reminderOffsetHours}
              reminderEmail={reminderEmail}
              isSubmitting={isSubmitting}
              onDeliveryChannelChange={(channel) => {
                setDeliveryChannel(channel);
                setErrorMessage(null);
              }}
              onRecipientEmailChange={(value) => {
                setRecipientEmail(value);
                setErrorMessage(null);
              }}
              onSelectPreset={(id) => {
                setPresetId(id);
                const chosen = EXPIRATION_PRESETS.find((p) => p.id === id);
                if (chosen?.burnAfterView) {
                  setMaxDownloads(1);
                } else if (maxDownloads === 1) {
                  setMaxDownloads(null);
                }
                if (
                  chosen &&
                  reminderOffsetHours &&
                  chosen.ttlSeconds <= Number(reminderOffsetHours) * 3600
                ) {
                  setReminderOffsetHours("");
                  setReminderEmail("");
                }
                setUpgradeNotice(null);
              }}
              onMaxDownloadsChange={(parsed) => {
                setMaxDownloads(parsed);
                if (parsed === 1) {
                  setPresetId("burn");
                } else if (presetId === "burn") {
                  setPresetId("24h");
                  if (reminderOffsetHours === "24") {
                    setReminderOffsetHours("");
                    setReminderEmail("");
                  }
                }
              }}
              onAvailableAtChange={setAvailableAtLocal}
              onPinEnabledChange={(enabled) => {
                setPinEnabled(enabled);
                if (!enabled) setPinInput("");
              }}
              onPinInputChange={setPinInput}
              onRequireAttestationChange={(enabled) => {
                setRequireAttestation(enabled);
                if (!enabled) {
                  setRequiredAttestationCount(1);
                }
              }}
              onRequiredAttestationCountChange={(count) => {
                setRequiredAttestationCount(count);
                if (count > 1) {
                  if (presetId === "burn") {
                    setPresetId("24h");
                  }
                  if (maxDownloads !== null && maxDownloads < count) {
                    setMaxDownloads(count);
                  }
                }
              }}
              onWatermarkPreviewChange={setWatermarkPreview}
              onReminderOffsetHoursChange={setReminderOffsetHours}
              onReminderEmailChange={setReminderEmail}
            />
          </div>

          {progress && (
            <div
              className="rounded-md border border-border bg-surface-subtle p-4"
              aria-live="polite"
            >
              <ProgressBar
                label={progress.statusMessage}
                value={progress.completedChunks}
                max={Math.max(1, progress.totalChunks)}
              />
            </div>
          )}

          {upgradeNotice ? (
            <AlertBanner
              variant="warning"
              action={
                <Link
                  href="/app/billing"
                  className={buttonStyles({ variant: "primary", size: "sm" })}
                >
                  Upgrade Plan
                </Link>
              }
            >
              {upgradeNotice}
            </AlertBanner>
          ) : (
            errorMessage && (
              <AlertBanner
                variant="danger"
                action={
                  canResumeUpload ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => void handleResumeFailedUpload()}
                    >
                      Resume Failed Upload
                    </Button>
                  ) : undefined
                }
              >
                {errorMessage}
              </AlertBanner>
            )
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
            <span className="font-mono text-xs text-muted">
              {plannedChunks > 0
                ? `${formatBytes(activePayloadBytes)} · ${plannedChunks} ${
                    plannedChunks === 1 ? "chunk" : "chunks"
                  }`
                : "Ready for local encryption"}
            </span>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isSubmitting}
              loadingLabel="Encrypting & Uploading..."
              disabled={!canSubmit}
            >
              {deliveryChannel === "email"
                ? matchedContact
                  ? "Encrypt & Queue Contact Drop"
                  : "Encrypt & Queue Split-Key Email"
                : "Encrypt & Create Link"}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
