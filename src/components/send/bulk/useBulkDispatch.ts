"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  EXPIRATION_PRESETS,
  type ExpirationPresetId,
  type PayloadMode,
} from "@/components/send/types";
import { MAX_BULK_RECIPIENTS_HARD_CAP, type ParsedCsvRecipient } from "@/lib/batches/csv";
import {
  DEFAULT_BULK_CONCURRENCY,
  dispatchBulkDropboxInviteRow,
  dispatchBulkTransferRow,
  runWithConcurrency,
  type BulkRowProgress,
} from "@/lib/batches/runner";
import type { BatchMode, BatchSummaryItem } from "@/lib/batches/validation";
import {
  encodeBase64Url,
  encryptBatchLabel,
  TRANSFER_LABEL_MAX_CHARS,
  type MatterMetadataPayload,
} from "@/lib/crypto";
import {
  type ChecklistSlotDefinition,
  DEFAULT_DROPBOX_MAX_SIZE_BYTES,
  type DropboxIntakeField,
  type DropboxSummaryItem,
} from "@/lib/dropboxes/validation";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import { decryptAccessibleMatterLabels } from "@/lib/matters/client";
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

function isDomainAllowed(
  email: string,
  allowedDomains?: readonly string[] | null,
): boolean {
  if (!allowedDomains || allowedDomains.length === 0) return true;
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex === -1) return false;
  const domain = trimmed.slice(atIndex + 1);
  return allowedDomains.some((d) => d.trim().toLowerCase() === domain);
}

export interface UseBulkDispatchParams {
  planTier: PlanTier;
  initialMatters: readonly MatterListItem[];
  transferTemplates: readonly RequestTemplateItem[];
  dropboxTemplates: readonly RequestTemplateItem[];
  initialDropboxes: readonly DropboxSummaryItem[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialMatterId: string | null;
}

export function useBulkDispatch({
  planTier,
  initialMatters,
  transferTemplates,
  dropboxTemplates,
  initialDropboxes,
  policiesSummary,
  initialMatterId,
}: UseBulkDispatchParams) {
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

  const abortControllerRef = useRef<AbortController | null>(null);

  const matchedInitMatter = initialMatterId
    ? initialMatters.find((m) => m.id === initialMatterId && m.status === "active") ?? null
    : null;
  const initialOrgId = matchedInitMatter?.organization_id ?? "";
  const initialPolicy =
    (initialOrgId
      ? policiesSummary?.byOrgId[initialOrgId]
      : policiesSummary?.personalPolicy) ?? null;

  const [batchMode, setBatchMode] = useState<BatchMode>("transfer");
  const [selectedOrgId, setSelectedOrgId] = useState<string>(initialOrgId);
  const [selectedMatterId, setSelectedMatterId] = useState<string>(
    matchedInitMatter?.id ?? "",
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [policyClampedNotice, setPolicyClampedNotice] = useState<string | null>(null);
  const [batchLabel, setBatchLabel] = useState("");
  const [recipients, setRecipients] = useState<ParsedCsvRecipient[]>([]);

  const [decryptedMattersById, setDecryptedMattersById] = useState<
    Record<string, MatterMetadataPayload>
  >({});

  const [payloadMode, setPayloadMode] = useState<PayloadMode>("file");
  const [sharedSecretText, setSharedSecretText] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [presetId, setPresetId] = useState<ExpirationPresetId>(
    initialPolicy?.forceBurnAfterView
      ? "burn"
      : initialPolicy?.maxTtlSeconds && initialPolicy.maxTtlSeconds < 86400
        ? mapTemplateToPresetId(initialPolicy.maxTtlSeconds, false, limits.maxTtlSeconds)
        : "24h",
  );
  const [maxDownloads, setMaxDownloads] = useState<number | null>(
    initialPolicy?.forceBurnAfterView ? 1 : null,
  );
  const [pinEnabled, setPinEnabled] = useState<boolean>(
    Boolean(initialPolicy?.requirePin),
  );
  const [sharedPin, setSharedPin] = useState("");
  const [requireAttestation, setRequireAttestation] = useState(false);
  const [watermarkPreview, setWatermarkPreview] = useState(false);
  const [filePiiSummary, setFilePiiSummary] = useState<PiiFilesScanSummary | null>(null);
  const [dismissedPiiSig, setDismissedPiiSig] = useState<string | null>(null);
  const [reminderOffsetHours, setReminderOffsetHours] = useState<"" | "6" | "24">("");
  const [reminderUseRecipientEmail, setReminderUseRecipientEmail] = useState(true);
  const [reminderFixedEmail, setReminderFixedEmail] = useState("");

  const [dropboxStrategy, setDropboxStrategy] = useState<"shared" | "per_client">("per_client");
  const [sharedDropboxId, setSharedDropboxId] = useState<string>("");
  const [dropboxTitle, setDropboxTitle] = useState("Client Document Upload");
  const [dropboxMaxSizeMb, setDropboxMaxSizeMb] = useState<number>(
    Math.min(
      Math.round(DEFAULT_DROPBOX_MAX_SIZE_BYTES / (1024 * 1024)),
      Math.round(limits.maxTransferSizeBytes / (1024 * 1024)),
    ),
  );
  const [dropboxMaxSubmissions, setDropboxMaxSubmissions] = useState(10);
  const [dropboxTtlDays, setDropboxTtlDays] = useState(7);
  const [dropboxQuorum, setDropboxQuorum] = useState<string>("");
  const [dropboxIntakeSchema, setDropboxIntakeSchema] = useState<readonly DropboxIntakeField[]>([]);
  const [dropboxChecklistSlots, setDropboxChecklistSlots] = useState<readonly ChecklistSlotDefinition[]>([]);
  const [customInviteNote, setCustomInviteNote] = useState("");

  const [isRunning, setIsRunning] = useState(false);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [rowProgressByEmail, setRowProgressByEmail] = useState<
    Record<string, BulkRowProgress>
  >({});
  const [runError, setRunError] = useState<string | null>(null);
  const [runSummary, setRunSummary] = useState<string | null>(null);

  const [batches, setBatches] = useState<BatchSummaryItem[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);

  const activePolicy =
    (selectedOrgId
      ? policiesSummary?.byOrgId[selectedOrgId]
      : policiesSummary?.personalPolicy) ?? null;

  const activeEffectivePinRequired = Boolean(activePolicy?.requirePin || pinEnabled);
  const activeMaxTtlSeconds = Math.min(
    limits.maxTtlSeconds,
    activePolicy?.maxTtlSeconds ?? limits.maxTtlSeconds,
  );
  const selectedPreset =
    EXPIRATION_PRESETS.find((p) => p.id === presetId) ?? EXPIRATION_PRESETS[0]!;

  const secretPiiSummary = useMemo(
    () =>
      payloadMode === "secret" && sharedSecretText.length > 0
        ? scanTextForPii(sharedSecretText)
        : null,
    [payloadMode, sharedSecretText],
  );

  useEffect(() => {
    if (payloadMode !== "file" || selectedFiles.length === 0) return undefined;
    let cancelled = false;
    void scanFilesForPii(selectedFiles).then((summary) => {
      if (!cancelled) {
        setFilePiiSummary(summary);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [payloadMode, selectedFiles]);

  const activeFilePiiSummary =
    payloadMode === "file" && selectedFiles.length > 0 ? filePiiSummary : null;
  const activePiiSummary =
    payloadMode === "secret" ? secretPiiSummary : activeFilePiiSummary;
  const activePiiSignature =
    activePiiSummary && activePiiSummary.totalCount > 0
      ? payloadMode === "secret"
        ? `bulk-secret:${activePiiSummary.totalCount}:${sharedSecretText.length}:${Object.values(activePiiSummary.byCategory).join(",")}`
        : `bulk-files:${activePiiSummary.totalCount}:${selectedFiles.map((f) => `${f.name}:${f.size}`).join("|")}`
      : null;

  const fetchBatches = useCallback(async () => {
    setBatchesLoading(true);
    try {
      const res = await fetch("/api/batches");
      const json = (await res.json().catch(() => null)) as {
        batches?: BatchSummaryItem[];
      } | null;
      if (res.ok && Array.isArray(json?.batches)) {
        setBatches(json.batches);
      }
    } finally {
      setBatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/batches");
        const json = (await res.json().catch(() => null)) as {
          batches?: BatchSummaryItem[];
        } | null;
        if (!cancelled && res.ok && Array.isArray(json?.batches)) {
          setBatches(json.batches);
        }
      } catch {
        // Ignore transient initial fetch errors; user can refresh manually.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
  const scopedMatters = initialMatters.filter(
    (m) =>
      m.status === "active" &&
      (selectedOrgId === ""
        ? m.organization_id === null
        : m.organization_id === selectedOrgId),
  );
  const scopedTemplates = (
    batchMode === "transfer" ? transferTemplates : dropboxTemplates
  ).filter((t) =>
    selectedOrgId === ""
      ? t.organization_id === null
      : t.organization_id === null || t.organization_id === selectedOrgId,
  );
  const scopedDropboxes = initialDropboxes.filter(
    (d) =>
      d.liveStatus === "active" &&
      (selectedOrgId === ""
        ? d.organizationId === null
        : d.organizationId === selectedOrgId),
  );

  function handleOrgScopeChange(nextOrgId: string) {
    setSelectedOrgId(nextOrgId);
    setSelectedMatterId("");
    setSelectedTemplateId("");
    setSharedDropboxId("");
    setPolicyClampedNotice(null);

    const pol =
      (nextOrgId
        ? policiesSummary?.byOrgId[nextOrgId]
        : policiesSummary?.personalPolicy) ?? null;
    if (pol?.requirePin) {
      setPinEnabled(true);
    }
    if (pol?.forceBurnAfterView) {
      setPresetId("burn");
      setMaxDownloads(1);
    }
  }

  function handleMatterChange(nextMatterId: string) {
    setSelectedMatterId(nextMatterId);
    if (nextMatterId) {
      const m = initialMatters.find((item) => item.id === nextMatterId);
      if (m) {
        setSelectedOrgId(m.organization_id ?? "");
      }
    }
  }

  function handleApplyTemplate(tplId: string) {
    setSelectedTemplateId(tplId);
    const list = batchMode === "transfer" ? transferTemplates : dropboxTemplates;
    const tpl = list.find((t) => t.id === tplId) ?? null;
    if (!tpl) {
      setPolicyClampedNotice(null);
      return;
    }

    const effectivePol =
      (selectedOrgId
        ? policiesSummary?.byOrgId[selectedOrgId]
        : policiesSummary?.personalPolicy) ?? null;
    const clamped = clampTemplateDefaultsWithPolicy(tpl, effectivePol);

    if (batchMode === "transfer") {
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
      setWatermarkPreview(clamped.watermarkPreview);
    } else {
      setDropboxMaxSubmissions(
        Math.max(clamped.maxSubmissions ?? 10, clamped.checklistSlots.length || 1),
      );
      setDropboxTtlDays(
        Math.max(1, Math.min(7, Math.round(clamped.ttlSeconds / 86400))),
      );
      setDropboxQuorum(
        clamped.quorumThreshold ? String(clamped.quorumThreshold) : "",
      );
      setDropboxIntakeSchema(clamped.intakeSchema);
      setDropboxChecklistSlots(clamped.checklistSlots);
    }

    setPolicyClampedNotice(
      clamped.clampedByPolicy
        ? "Organization security policy overrode weaker template defaults (e.g., mandatory PIN lock, Delete after viewing, or expiration cap)."
        : null,
    );
  }

  const updateRowProgress = useCallback((update: BulkRowProgress) => {
    setRowProgressByEmail((prev) => ({
      ...prev,
      [update.email.toLowerCase()]: update,
    }));
  }, []);

  async function executeRows(
    batchId: string,
    targetRows: readonly ParsedCsvRecipient[],
    modeAtStart: BatchMode,
  ) {
    setIsRunning(true);
    setRunError(null);
    setRunSummary(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setRowProgressByEmail((prev) => {
      const next = { ...prev };
      for (const row of targetRows) {
        next[row.email.toLowerCase()] = {
          email: row.email,
          state: "queued",
        };
      }
      return next;
    });

    const kek = getKek();
    let successCount = 0;
    let failureCount = 0;

    await runWithConcurrency(
      targetRows,
      DEFAULT_BULK_CONCURRENCY,
      async (row) => {
        try {
          if (modeAtStart === "transfer") {
            await dispatchBulkTransferRow(row, {
              batchId,
              organizationId: selectedOrgId || null,
              matterId: selectedMatterId || null,
              payloadKind: payloadMode === "secret" ? "secret" : "files",
              sharedSecretText,
              files: selectedFiles,
              ttlSeconds: Math.min(selectedPreset.ttlSeconds, activeMaxTtlSeconds),
              burnAfterView: Boolean(
                selectedPreset.burnAfterView || activePolicy?.forceBurnAfterView,
              ),
              maxDownloads:
                selectedPreset.burnAfterView || activePolicy?.forceBurnAfterView
                  ? 1
                  : maxDownloads,
              sharedPin: sharedPin.trim(),
              requireAttestation,
              watermarkPreview: Boolean(
                activePolicy?.enforceWatermarkPreview || watermarkPreview,
              ),
              reminderOffsetHours:
                reminderOffsetHours === "6"
                  ? 6
                  : reminderOffsetHours === "24"
                    ? 24
                    : null,
              reminderUseRecipientEmail,
              reminderFixedEmail: reminderFixedEmail.trim(),
              kek,
              userId,
              onRowProgress: updateRowProgress,
            });
          } else {
            await dispatchBulkDropboxInviteRow(row, {
              batchId,
              strategy: dropboxStrategy,
              sharedDropboxId:
                dropboxStrategy === "shared" ? sharedDropboxId || null : null,
              dropboxTitle: dropboxTitle.trim(),
              organizationId: selectedOrgId || null,
              matterId: selectedMatterId || null,
              maxSizeBytes: dropboxMaxSizeMb * 1024 * 1024,
              maxSubmissions: dropboxMaxSubmissions,
              ttlSeconds: dropboxTtlDays * 86400,
              quorumThreshold:
                selectedOrgId && dropboxQuorum ? Number(dropboxQuorum) : null,
              intakeSchema: dropboxIntakeSchema,
              checklistSlots: dropboxChecklistSlots,
              customNote: customInviteNote.trim(),
              onRowProgress: updateRowProgress,
            });
          }
          successCount += 1;
        } catch {
          failureCount += 1;
        }
      },
      controller.signal,
    );

    abortControllerRef.current = null;
    setIsRunning(false);
    setRunSummary(
      `Dispatched ${successCount} of ${targetRows.length} recipient${targetRows.length === 1 ? "" : "s"}${failureCount > 0 ? ` (${failureCount} failed; you can retry failed rows below)` : ""}.`,
    );
    void fetchBatches();
  }

  async function handleStartBatch(event: FormEvent) {
    event.preventDefault();
    if (isRunning) return;
    setRunError(null);
    setRunSummary(null);

    const maxCap = Math.min(limits.maxBatchRecipients, MAX_BULK_RECIPIENTS_HARD_CAP);
    if (recipients.length === 0) {
      setRunError("Add or import at least 1 recipient before dispatching.");
      return;
    }
    if (recipients.length > maxCap) {
      setRunError(
        `Your ${planTier.toUpperCase()} plan allows up to ${maxCap} recipients per batch.`,
      );
      return;
    }

    const seenEmails = new Set<string>();
    for (const row of recipients) {
      const email = row.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setRunError(`Invalid email address: "${row.email || "(blank)"}".`);
        return;
      }
      if (seenEmails.has(email)) {
        setRunError(`Duplicate recipient email found: ${email}.`);
        return;
      }
      seenEmails.add(email);

      if (!isDomainAllowed(email, activePolicy?.allowedRecipientDomains)) {
        setRunError(
          `Recipient ${email} is blocked by the organization's allowed recipient domain policy.`,
        );
        return;
      }
      if (row.pin.trim().length > 0 && row.pin.trim().length < 6) {
        setRunError(`PIN for ${email} must be at least 6 characters.`);
        return;
      }
      if (
        activeEffectivePinRequired &&
        row.pin.trim().length === 0 &&
        sharedPin.trim().length < 6
      ) {
        setRunError(
          `A 6+ character PIN is required for ${email} (provide a per-row CSV PIN or fallback shared PIN).`,
        );
        return;
      }
    }

    if (batchMode === "transfer") {
      if (payloadMode === "secret" && sharedSecretText.length === 0) {
        setRunError("Enter a secret payload to encrypt for your recipients.");
        return;
      }
      if (payloadMode === "file" && selectedFiles.length === 0) {
        setRunError("Select one or more files to encrypt for your recipients.");
        return;
      }
      const totalBytes =
        payloadMode === "secret"
          ? new TextEncoder().encode(sharedSecretText).byteLength
          : selectedFiles.reduce((sum, f) => sum + f.size, 0);
      if (totalBytes > limits.maxTransferSizeBytes) {
        setRunError(
          `Payload exceeds your ${formatBytes(limits.maxTransferSizeBytes)} per-transfer plan limit.`,
        );
        return;
      }
      if (
        reminderOffsetHours !== "" &&
        !reminderUseRecipientEmail &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reminderFixedEmail.trim())
      ) {
        setRunError("Enter a valid email address for reminder notifications.");
        return;
      }
    } else {
      if (dropboxStrategy === "shared" && !sharedDropboxId) {
        setRunError("Select an existing active dropbox to invite clients into.");
        return;
      }
      if (dropboxStrategy === "per_client" && dropboxTitle.trim().length < 2) {
        setRunError("Enter a neutral dropbox title (at least 2 characters).");
        return;
      }
    }

    const normalizedBatchLabel = batchLabel.trim();
    const kek = getKek();
    if (normalizedBatchLabel.length > 0 && (!isUnlocked || !kek || !userId)) {
      setRunError("Unlock your Personal Vault to encrypt your private batch label.");
      openUnlockModal();
      return;
    }

    const batchUuid = crypto.randomUUID();
    let encryptedBatchLabelB64: string | null = null;
    if (normalizedBatchLabel.length > 0 && kek && userId) {
      const blob = await encryptBatchLabel(
        {
          version: 1,
          label: normalizedBatchLabel.slice(0, TRANSFER_LABEL_MAX_CHARS),
          tags: [],
        },
        kek,
        batchUuid,
        userId,
      );
      encryptedBatchLabelB64 = encodeBase64Url(blob);
    }

    const createRes = await fetch("/api/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: batchUuid,
        mode: batchMode,
        recipient_count: recipients.length,
        ...(selectedOrgId ? { organization_id: selectedOrgId } : {}),
        ...(selectedMatterId ? { matter_id: selectedMatterId } : {}),
        ...(batchMode === "dropbox_invite" &&
          dropboxStrategy === "shared" &&
          sharedDropboxId
          ? { target_dropbox_id: sharedDropboxId }
          : {}),
        ...(encryptedBatchLabelB64
          ? { encrypted_batch_label: encryptedBatchLabelB64 }
          : {}),
      }),
    });

    const createJson = (await createRes.json().catch(() => null)) as {
      batch?: BatchSummaryItem;
      message?: string;
      error?: string;
    } | null;

    if (!createRes.ok || !createJson?.batch) {
      setRunError(
        createJson?.message ??
        createJson?.error ??
        "Unable to create dispatch batch.",
      );
      return;
    }

    setActiveBatchId(createJson.batch.id);
    setBatches((prev) => [createJson.batch!, ...prev]);
    await executeRows(createJson.batch.id, recipients, batchMode);
  }

  async function handleRetryFailed() {
    if (!activeBatchId || isRunning) return;
    const failedRows = recipients.filter(
      (r) =>
        rowProgressByEmail[r.email.trim().toLowerCase()]?.state === "failed",
    );
    if (failedRows.length === 0) return;
    await executeRows(activeBatchId, failedRows, batchMode);
  }

  function handleHardenSecurity() {
    setPinEnabled(true);
    setPresetId("burn");
    setMaxDownloads(1);
    setReminderOffsetHours("");
  }

  function handleMaskSecretPii() {
    const { maskedText } = maskPiiInText(sharedSecretText);
    setSharedSecretText(maskedText);
    setDismissedPiiSig(null);
  }

  function handleDismissPii(signature: string) {
    setDismissedPiiSig(signature);
  }

  function switchBatchMode(mode: BatchMode) {
    setBatchMode(mode);
    setSelectedTemplateId("");
    setPolicyClampedNotice(null);
  }

  function clearProgress() {
    setRowProgressByEmail({});
    setActiveBatchId(null);
  }

  function abortRemaining() {
    abortControllerRef.current?.abort();
  }

  const completedCount = recipients.filter((r) => {
    const state = rowProgressByEmail[r.email.trim().toLowerCase()]?.state;
    return state === "sent" || state === "failed";
  }).length;
  const failedRowsCount = recipients.filter(
    (r) => rowProgressByEmail[r.email.trim().toLowerCase()]?.state === "failed",
  ).length;
  const secretBytesLength =
    payloadMode === "secret"
      ? new TextEncoder().encode(sharedSecretText).byteLength
      : 0;

  return {
    limits,
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    openUnlockModal,
    batchMode,
    switchBatchMode,
    selectedOrgId,
    selectedMatterId,
    selectedTemplateId,
    policyClampedNotice,
    batchLabel,
    setBatchLabel,
    recipients,
    setRecipients,
    payloadMode,
    setPayloadMode,
    sharedSecretText,
    setSharedSecretText,
    selectedFiles,
    setSelectedFiles,
    presetId,
    setPresetId,
    maxDownloads,
    setMaxDownloads,
    sharedPin,
    setSharedPin,
    setPinEnabled,
    requireAttestation,
    setRequireAttestation,
    watermarkPreview,
    setWatermarkPreview,
    reminderOffsetHours,
    setReminderOffsetHours,
    reminderUseRecipientEmail,
    setReminderUseRecipientEmail,
    reminderFixedEmail,
    setReminderFixedEmail,
    dropboxStrategy,
    setDropboxStrategy,
    sharedDropboxId,
    setSharedDropboxId,
    dropboxTitle,
    setDropboxTitle,
    dropboxMaxSizeMb,
    setDropboxMaxSizeMb,
    dropboxMaxSubmissions,
    setDropboxMaxSubmissions,
    dropboxTtlDays,
    setDropboxTtlDays,
    dropboxQuorum,
    setDropboxQuorum,
    customInviteNote,
    setCustomInviteNote,
    isRunning,
    activeBatchId,
    rowProgressByEmail,
    runError,
    setRunError,
    runSummary,
    batches,
    setBatches,
    batchesLoading,
    activePolicy,
    activeEffectivePinRequired,
    activeMaxTtlSeconds,
    selectedPreset,
    activeFilePiiSummary,
    activePiiSummary,
    activePiiSignature,
    dismissedPiiSig,
    effectiveDecryptedMatters,
    scopedMatters,
    scopedTemplates,
    scopedDropboxes,
    completedCount,
    failedRowsCount,
    secretBytesLength,
    fetchBatches,
    handleOrgScopeChange,
    handleMatterChange,
    handleApplyTemplate,
    handleStartBatch,
    handleRetryFailed,
    handleHardenSecurity,
    handleMaskSecretPii,
    handleDismissPii,
    clearProgress,
    abortRemaining,
  };
}
