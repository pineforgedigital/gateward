"use client";

import { useEffect, useMemo, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  resolveSendPresetValues,
  type SendPresetKey,
} from "@/components/send/SendPresetsBar";
import {
  type AcceptedContactTarget,
  type DeliveryChannel,
  EXPIRATION_PRESETS,
  type ExpirationPresetId,
  type PayloadMode,
} from "@/components/send/types";
import { useTransferSubmission } from "@/components/send/useTransferSubmission";
import { calculateChunkCount, type MatterMetadataPayload } from "@/lib/crypto";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import {
  decryptAccessibleMatterLabels,
  formatMatterOptionLabel,
} from "@/lib/matters/client";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import {
  maskPiiInText,
  type PiiFilesScanSummary,
  scanFilesForPii,
  scanTextForPii,
} from "@/lib/privacy/pii-scanner";
import {
  clampQuickSecretPresetId,
  resolveQuickSecretDefaults,
} from "@/lib/transfers/quick-secret";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";

export function mapTemplateToPresetId(
  ttlSeconds: number,
  burnAfterView: boolean,
  maxPlanTtlSeconds: number,
): ExpirationPresetId {
  if (burnAfterView) return "burn";
  const capped = Math.min(ttlSeconds, maxPlanTtlSeconds);
  if (capped <= 3600) return "1h";
  if (capped <= 86400) return "24h";
  if (capped <= 259200) return "3d";
  if (capped <= 604800) return "7d";
  return "30d";
}

export interface UseSendFormStateParams {
  acceptedContacts: AcceptedContactTarget[];
  initialMatters: readonly MatterListItem[];
  initialTemplates: readonly RequestTemplateItem[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialTemplateId: string | null;
  initialMatterId: string | null;
  planTier: PlanTier;
}

export function useSendFormState({
  acceptedContacts,
  initialMatters,
  initialTemplates,
  policiesSummary,
  initialTemplateId,
  initialMatterId,
  planTier,
}: UseSendFormStateParams) {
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

  const submission = useTransferSubmission();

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
      ? "Organization security rules adjusted weaker template defaults (such as passcode requirement, burn mode, or max lifetime)."
      : null,
  );
  const [decryptedMattersById, setDecryptedMattersById] = useState<
    Record<string, MatterMetadataPayload>
  >({});

  const [mode, setMode] = useState<PayloadMode>("secret");
  const [quickSecretMode, setQuickSecretMode] = useState<boolean>(false);
  const [showQuickSecretInput, setShowQuickSecretInput] =
    useState<boolean>(false);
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
  const [requiredAttestationCount, setRequiredAttestationCount] =
    useState<number>(initClamped?.requiredAttestationCount ?? 1);
  const [watermarkPreview, setWatermarkPreview] = useState<boolean>(
    Boolean(
      initClamped?.watermarkPreview || initPolicy?.enforceWatermarkPreview,
    ),
  );
  const [requireFenceView, setRequireFenceView] = useState<boolean>(false);
  const [showMoreOptions, setShowMoreOptions] = useState<boolean>(
    Boolean(
      matchedInitMatter ||
        matchedInitTemplate ||
        initPolicy?.requirePin ||
        initPolicy?.requireSplitKeyEmail ||
        initPolicy?.enforceWatermarkPreview,
    ),
  );
  const [filePiiSummary, setFilePiiSummary] =
    useState<PiiFilesScanSummary | null>(null);
  const [dismissedPiiSig, setDismissedPiiSig] = useState<string | null>(null);
  const [reminderOffsetHours, setReminderOffsetHours] = useState<
    "" | "6" | "24"
  >("");
  const [reminderEmail, setReminderEmail] = useState("");

  const [showLabelSection, setShowLabelSection] = useState(false);
  const [privateLabel, setPrivateLabel] = useState("");
  const [privateNote, setPrivateNote] = useState("");
  const [privateTagsInput, setPrivateTagsInput] = useState("");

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

  const activeTransferOrgId = selectedMatter?.organization_id ?? null;
  const activeSendPolicy =
    (activeTransferOrgId
      ? policiesSummary?.byOrgId[activeTransferOrgId]
      : policiesSummary?.personalPolicy) ?? null;
  const policyEnforcesWatermark = Boolean(
    activeSendPolicy?.enforceWatermarkPreview,
  );
  const policyEnforcesPin = Boolean(activeSendPolicy?.requirePin);
  const policyForceBurn = Boolean(activeSendPolicy?.forceBurnAfterView);
  const policyRequireSplitKeyEmail = Boolean(
    activeSendPolicy?.requireSplitKeyEmail,
  );

  function clampCurrentSettingsToPolicy(
    pol: typeof activeSendPolicy,
    expandDrawerOnConstraint: boolean,
  ) {
    if (!pol) return;
    if (pol.requirePin) {
      setPinEnabled(true);
      if (expandDrawerOnConstraint) {
        setShowMoreOptions(true);
      }
    }
    if (pol.forceBurnAfterView) {
      setPresetId("burn");
      setMaxDownloads(1);
    } else if (pol.maxTtlSeconds) {
      const currentTtl =
        EXPIRATION_PRESETS.find((p) => p.id === presetId)?.ttlSeconds ?? 86400;
      if (currentTtl > pol.maxTtlSeconds) {
        setPresetId(
          mapTemplateToPresetId(pol.maxTtlSeconds, false, limits.maxTtlSeconds),
        );
      }
    }
    if (pol.enforceWatermarkPreview) {
      setWatermarkPreview(true);
      if (expandDrawerOnConstraint) {
        setShowMoreOptions(true);
      }
    }
    if (pol.requireSplitKeyEmail) {
      setDeliveryChannel("email");
      if (expandDrawerOnConstraint) {
        setShowMoreOptions(true);
      }
    }
  }

  function handleSelectMatter(nextMatterId: string) {
    setSelectedMatterId(nextMatterId);
    const matter = nextMatterId
      ? initialMatters.find((m) => m.id === nextMatterId) ?? null
      : null;
    const pol =
      (matter?.organization_id
        ? policiesSummary?.byOrgId[matter.organization_id]
        : policiesSummary?.personalPolicy) ?? null;
    clampCurrentSettingsToPolicy(pol, true);
  }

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
      (clamped.maxDownloads !== null && !clamped.burnAfterView) ||
      clamped.requireAttestation ||
      clamped.watermarkPreview
    ) {
      setShowMoreOptions(true);
    }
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
        ? "Organization security rules adjusted weaker template defaults (such as passcode requirement, burn mode, or max lifetime)."
        : null,
    );
  }

  function handleSelectScenarioPreset(key: SendPresetKey) {
    const resolved = resolveSendPresetValues(
      key,
      activeSendPolicy,
      limits.maxTtlSeconds,
    );
    setPresetId(resolved.presetId);
    setMaxDownloads(resolved.maxDownloads);
    setPinEnabled(resolved.pinEnabled);
    if (!resolved.pinEnabled) {
      setPinInput("");
    }
    setRequireAttestation(resolved.requireAttestation);
    setRequiredAttestationCount(resolved.requiredAttestationCount);
    setWatermarkPreview(resolved.watermarkPreview);
    const nextTtl =
      EXPIRATION_PRESETS.find((p) => p.id === resolved.presetId)?.ttlSeconds ??
      86400;
    if (reminderOffsetHours && nextTtl <= Number(reminderOffsetHours) * 3600) {
      setReminderOffsetHours("");
      setReminderEmail("");
    }
    if (resolved.requireAttestation || resolved.watermarkPreview) {
      setShowMoreOptions(true);
    }
    submission.setUpgradeNotice(null);
  }

  const effectiveWatermarkPreview =
    policyEnforcesWatermark || watermarkPreview;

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
    void scanFilesForPii(selectedFiles)
      .then((summary) => {
        if (!cancelled) {
          setFilePiiSummary(summary);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFilePiiSummary(null);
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

  const effectivePinEnabled =
    (policyEnforcesPin || pinEnabled) && matchedContact === null;

  const activeScenarioPreset = useMemo<SendPresetKey | null>(() => {
    const candidates: SendPresetKey[] = [
      "quick_send",
      "high_security",
      "formal_handoff",
    ];
    for (const candidate of candidates) {
      const target = resolveSendPresetValues(
        candidate,
        activeSendPolicy,
        limits.maxTtlSeconds,
      );
      if (
        presetId === target.presetId &&
        maxDownloads === target.maxDownloads &&
        (policyEnforcesPin || pinEnabled) === target.pinEnabled &&
        requireAttestation === target.requireAttestation &&
        requiredAttestationCount === target.requiredAttestationCount &&
        (policyEnforcesWatermark || watermarkPreview) ===
          target.watermarkPreview
      ) {
        return candidate;
      }
    }
    return null;
  }, [
    activeSendPolicy,
    limits.maxTtlSeconds,
    presetId,
    maxDownloads,
    policyEnforcesPin,
    pinEnabled,
    requireAttestation,
    requiredAttestationCount,
    policyEnforcesWatermark,
    watermarkPreview,
  ]);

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
    !submission.isSubmitting &&
    (!effectivePinEnabled || pinInput.length >= 6) &&
    (reminderOffsetHours === "" ||
      matchedContact !== null ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reminderEmail.trim())) &&
    (deliveryChannel !== "email" ||
      (normalizedEmail.length > 0 && isValidEmailInput)) &&
    ((mode === "secret" && secretText.length > 0) ||
      (mode === "file" && selectedFiles.length > 0));

  function clearComposerAfterSend() {
    setSecretText("");
    setSelectedFiles([]);
    setPinInput("");
    setPinEnabled(Boolean(policyEnforcesPin));
    setRequireAttestation(false);
    setRequiredAttestationCount(1);
    setWatermarkPreview(Boolean(policyEnforcesWatermark));
    setRequireFenceView(false);
    setReminderOffsetHours("");
    setReminderEmail("");
    setPrivateLabel("");
    setPrivateNote("");
    setPrivateTagsInput("");
    setShowLabelSection(false);
  }

  function handleReset() {
    setSecretText("");
    setSelectedFiles([]);
    setRecipientEmail("");
    setShowQuickSecretInput(false);
    if (quickSecretMode) {
      const defaults = resolveQuickSecretDefaults({
        planTier,
        policy: activeSendPolicy,
      });
      setPresetId(defaults.presetId);
      setMaxDownloads(defaults.maxDownloads);
      setPinEnabled(defaults.pinEnabled);
      setWatermarkPreview(defaults.watermarkPreview);
      setDeliveryChannel(defaults.deliveryChannel);
    } else {
      setPinEnabled(Boolean(policyEnforcesPin));
      setWatermarkPreview(Boolean(policyEnforcesWatermark));
    }
    setPinInput("");
    setRequireFenceView(false);
    setShowLabelSection(false);
    setPrivateLabel("");
    setPrivateNote("");
    setPrivateTagsInput("");
    submission.resetSubmissionState();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    await submission.submitTransfer({
      mode,
      secretText,
      selectedFiles,
      selectedBundleBytes,
      plannedChunks,
      deliveryChannel,
      matchedContact,
      normalizedEmail,
      ttlSeconds: selectedPreset.ttlSeconds,
      burnAfterView: selectedPreset.burnAfterView,
      selectedMatterId,
      selectedOrganizationId: selectedMatter?.organization_id ?? null,
      maxDownloads,
      availableAtLocal,
      effectivePinEnabled,
      pinInput,
      requireAttestation,
      requiredAttestationCount,
      effectiveWatermarkPreview,
      requireFenceView,
      reminderOffsetHours,
      reminderEmail,
      privateLabel,
      privateNote,
      privateTagsInput,
      isUnlocked,
      userId,
      getKek,
      onSuccessCleanup: clearComposerAfterSend,
    });
  }

  function handleHardenPiiSecurity() {
    setPinEnabled(true);
    setShowMoreOptions(true);
    if (!(requireAttestation && requiredAttestationCount > 1)) {
      setPresetId("burn");
      setMaxDownloads(1);
      setReminderOffsetHours("");
      setReminderEmail("");
    }
  }

  function handleMaskPiiText() {
    const { maskedText } = maskPiiInText(secretText);
    setSecretText(maskedText);
    setDismissedPiiSig(null);
  }

  function enterQuickSecretMode() {
    const defaults = resolveQuickSecretDefaults({
      planTier,
      policy: activeSendPolicy,
      currentDeliveryChannel: deliveryChannel,
    });
    setMode("secret");
    setQuickSecretMode(true);
    setShowQuickSecretInput(false);
    setPresetId(defaults.presetId);
    setMaxDownloads(defaults.maxDownloads);
    setPinEnabled(defaults.pinEnabled);
    if (!defaults.pinEnabled) {
      setPinInput("");
    }
    setRequireAttestation(false);
    setRequiredAttestationCount(1);
    setWatermarkPreview(defaults.watermarkPreview);
    setRequireFenceView(false);
    setAvailableAtLocal("");
    setReminderOffsetHours("");
    setReminderEmail("");
    setDeliveryChannel(defaults.deliveryChannel);
    setShowMoreOptions(false);
    submission.setErrorMessage(null);
    submission.setUpgradeNotice(null);
  }

  function exitQuickSecretMode(nextMode: PayloadMode) {
    setQuickSecretMode(false);
    setShowQuickSecretInput(false);
    setMode(nextMode);
    submission.setErrorMessage(null);
  }

  function handleSelectExpirationPreset(id: ExpirationPresetId) {
    const nextId = quickSecretMode
      ? clampQuickSecretPresetId(id, { planTier, policy: activeSendPolicy })
      : id;
    setPresetId(nextId);
    const chosen = EXPIRATION_PRESETS.find((p) => p.id === nextId);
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
    submission.setUpgradeNotice(null);
  }

  function handleMaxDownloadsChange(parsed: number | null) {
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
  }

  function handlePinEnabledChange(enabled: boolean) {
    if (policyEnforcesPin && !enabled) return;
    setPinEnabled(enabled);
    if (!enabled) setPinInput("");
  }

  function handleRequireAttestationChange(enabled: boolean) {
    setRequireAttestation(enabled);
    if (!enabled) {
      setRequiredAttestationCount(1);
    }
  }

  function handleRequiredAttestationCountChange(count: number) {
    setRequiredAttestationCount(count);
    if (count > 1) {
      if (presetId === "burn" && !policyForceBurn) {
        setPresetId("24h");
      }
      if (maxDownloads !== null && maxDownloads < count) {
        setMaxDownloads(count);
      }
    }
  }

  const matterOptions = initialMatters
    .filter((m) => m.status === "active")
    .map((m) => ({
      id: m.id,
      label: formatMatterOptionLabel(m, effectiveDecryptedMatters),
    }));

  return {
    limits,
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    openUnlockModal,
    submission,
    selectedMatterId,
    selectedTemplateId,
    matterOptions,
    policyClampedNotice,
    mode,
    setMode,
    quickSecretMode,
    showQuickSecretInput,
    setShowQuickSecretInput,
    enterQuickSecretMode,
    exitQuickSecretMode,
    deliveryChannel,
    setDeliveryChannel,
    recipientEmail,
    setRecipientEmail,
    secretText,
    setSecretText,
    selectedFiles,
    setSelectedFiles,
    presetId,
    selectedPreset,
    maxDownloads,
    availableAtLocal,
    setAvailableAtLocal,
    pinEnabled,
    pinInput,
    setPinInput,
    requireAttestation,
    requiredAttestationCount,
    watermarkPreview,
    setWatermarkPreview,
    requireFenceView,
    setRequireFenceView,
    showMoreOptions,
    setShowMoreOptions,
    reminderOffsetHours,
    setReminderOffsetHours,
    reminderEmail,
    setReminderEmail,
    showLabelSection,
    setShowLabelSection,
    privateLabel,
    setPrivateLabel,
    privateNote,
    setPrivateNote,
    privateTagsInput,
    setPrivateTagsInput,
    activeSendPolicy,
    policyEnforcesWatermark,
    policyEnforcesPin,
    policyForceBurn,
    policyRequireSplitKeyEmail,
    activeFilePiiSummary,
    activePiiSummary,
    activePiiSignature,
    dismissedPiiSig,
    setDismissedPiiSig,
    normalizedEmail,
    matchedContact,
    activeScenarioPreset,
    secretBytesLength,
    activePayloadBytes,
    plannedChunks,
    maxUploadBytes,
    canSubmit,
    handleSelectMatter,
    applySendTemplate,
    handleSelectScenarioPreset,
    handleHardenPiiSecurity,
    handleMaskPiiText,
    handleSelectExpirationPreset,
    handleMaxDownloadsChange,
    handlePinEnabledChange,
    handleRequireAttestationChange,
    handleRequiredAttestationCountChange,
    clearComposerAfterSend,
    handleReset,
    handleSubmit,
  };
}
