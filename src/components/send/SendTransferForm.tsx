"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { PiiPreflightBanner } from "@/components/send/PiiPreflightBanner";
import { SendCompletedCard } from "@/components/send/SendCompletedCard";
import { SendPayloadComposer } from "@/components/send/SendPayloadComposer";
import {
  resolveSendPresetValues,
  SendPresetsBar,
  type SendPresetKey,
} from "@/components/send/SendPresetsBar";
import { SendSecurityPolicyCard } from "@/components/send/SendSecurityPolicyCard";
import { SendUndoBanner } from "@/components/send/SendUndoBanner";
import { useTransferSubmission } from "@/components/send/useTransferSubmission";
import {
  type AcceptedContactTarget,
  type DeliveryChannel,
  EXPIRATION_PRESETS,
  type ExpirationPresetId,
  type PayloadMode,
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
import { calculateChunkCount } from "@/lib/crypto";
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
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";
import { formatBytes } from "@/lib/transfers/format";

export type { AcceptedContactTarget };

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

  const {
    isSubmitting,
    progress,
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
    submitTransfer,
    handleResumeFailedUpload,
    resetSubmissionState,
  } = useTransferSubmission();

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
  const [requiredAttestationCount, setRequiredAttestationCount] =
    useState<number>(initClamped?.requiredAttestationCount ?? 1);
  const [watermarkPreview, setWatermarkPreview] = useState<boolean>(
    Boolean(
      initClamped?.watermarkPreview || initPolicy?.enforceWatermarkPreview,
    ),
  );
  const [showMoreOptions, setShowMoreOptions] = useState<boolean>(
    Boolean(
      (initClamped?.maxDownloads !== null &&
        initClamped?.maxDownloads !== undefined &&
        !initClamped.burnAfterView) ||
        initClamped?.requireAttestation ||
        initClamped?.watermarkPreview ||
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
    setUpgradeNotice(null);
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
    !isSubmitting &&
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
    setPinEnabled(Boolean(policyEnforcesPin));
    setPinInput("");
    setWatermarkPreview(Boolean(policyEnforcesWatermark));
    setShowLabelSection(false);
    setPrivateLabel("");
    setPrivateNote("");
    setPrivateTagsInput("");
    resetSubmissionState();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    await submitTransfer({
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
        eyebrow="Encrypted transfer"
        title="Send files or secret privately"
        description="Everything is locked inside your browser before leaving your device."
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
              Text message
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
              Upload files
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
                    label="Apply request template (optional)"
                    disabled={isSubmitting}
                    value={selectedTemplateId}
                    onChange={(e) => applySendTemplate(e.target.value)}
                  >
                    <option value="">No template (custom settings)</option>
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
                    label="File under client matter (optional)"
                    disabled={isSubmitting}
                    value={selectedMatterId}
                    onChange={(e) => handleSelectMatter(e.target.value)}
                  >
                    <option value="">Standalone transfer (no matter)</option>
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
                needsSecurityHardening={
                  !pinEnabled || !selectedPreset.burnAfterView
                }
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

          <div className="space-y-5 border-t border-border pt-6">
            <SendPresetsBar
              activePreset={activeScenarioPreset}
              disabled={isSubmitting}
              onSelectPreset={handleSelectScenarioPreset}
            />

            <SendSecurityPolicyCard
              deliveryChannel={deliveryChannel}
              recipientEmail={recipientEmail}
              normalizedEmail={normalizedEmail}
              acceptedContacts={acceptedContacts}
              matchedContact={matchedContact}
              presetId={presetId}
              selectedTtlSeconds={selectedPreset.ttlSeconds}
              maxTtlSeconds={limits.maxTtlSeconds}
              maxPolicyTtlSeconds={activeSendPolicy?.maxTtlSeconds ?? null}
              planTier={planTier}
              maxDownloads={maxDownloads}
              availableAtLocal={availableAtLocal}
              pinEnabled={pinEnabled}
              pinInput={pinInput}
              requireAttestation={requireAttestation}
              requiredAttestationCount={requiredAttestationCount}
              watermarkPreview={watermarkPreview}
              policyEnforcesWatermark={policyEnforcesWatermark}
              policyEnforcesPin={policyEnforcesPin}
              policyForceBurn={policyForceBurn}
              policyRequireSplitKeyEmail={policyRequireSplitKeyEmail}
              showMoreOptions={showMoreOptions}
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
                if (policyEnforcesPin && !enabled) return;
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
                  if (presetId === "burn" && !policyForceBurn) {
                    setPresetId("24h");
                  }
                  if (maxDownloads !== null && maxDownloads < count) {
                    setMaxDownloads(count);
                  }
                }
              }}
              onWatermarkPreviewChange={setWatermarkPreview}
              onToggleMoreOptions={() => setShowMoreOptions((prev) => !prev)}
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
                  Upgrade plan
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
                      onClick={() =>
                        void handleResumeFailedUpload(clearComposerAfterSend)
                      }
                    >
                      Resume failed upload
                    </Button>
                  ) : undefined
                }
              >
                {errorMessage}
              </AlertBanner>
            )
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
            <span className="text-xs text-muted">
              {plannedChunks > 0
                ? `${formatBytes(activePayloadBytes)} · ${plannedChunks} ${
                    plannedChunks === 1 ? "encrypted part" : "encrypted parts"
                  }`
                : "Ready to encrypt in your browser"}
            </span>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isSubmitting}
              loadingLabel="Locking & uploading..."
              disabled={!canSubmit}
            >
              {deliveryChannel === "email"
                ? matchedContact
                  ? "Encrypt & deliver to contact"
                  : "Encrypt & send by email"
                : "Encrypt & create private link"}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
