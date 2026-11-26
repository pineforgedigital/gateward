"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { PiiPreflightBanner } from "@/components/send/PiiPreflightBanner";
import { BulkBatchHistoryPanel } from "@/components/send/bulk/BulkBatchHistoryPanel";
import { BulkRecipientTable } from "@/components/send/bulk/BulkRecipientTable";
import {
  EXPIRATION_PRESETS,
  type ExpirationPresetId,
  type PayloadMode,
} from "@/components/send/types";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Input,
  LockIcon,
  ProgressBar,
  SectionHeader,
  Select,
  Switch,
  Textarea,
} from "@/components/ui";
import { MAX_BULK_RECIPIENTS_HARD_CAP, type ParsedCsvRecipient } from "@/lib/batches/csv";
import {
  DEFAULT_BULK_CONCURRENCY,
  dispatchBulkDropboxInviteRow,
  dispatchBulkTransferRow,
  runWithConcurrency,
  type BulkRowProgress,
} from "@/lib/batches/runner";
import {
  maskPiiInText,
  type PiiFilesScanSummary,
  scanFilesForPii,
  scanTextForPii,
} from "@/lib/privacy/pii-scanner";
import type { BatchMode, BatchSummaryItem } from "@/lib/batches/validation";
import {
  encodeBase64Url,
  encryptBatchLabel,
  TRANSFER_LABEL_MAX_CHARS,
} from "@/lib/crypto";
import {
  type ChecklistSlotDefinition,
  DEFAULT_DROPBOX_MAX_SIZE_BYTES,
  type DropboxIntakeField,
  type DropboxSummaryItem,
} from "@/lib/dropboxes/validation";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import {
  decryptAccessibleMatterLabels,
  formatMatterOptionLabel,
} from "@/lib/matters/client";
import type {
  MatterOrgOption,
  UserOrgPoliciesSummary,
} from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";
import { formatBytes } from "@/lib/transfers/format";

interface BulkDispatchTabProps {
  planTier: PlanTier;
  initialMatters?: readonly MatterListItem[];
  transferTemplates?: readonly RequestTemplateItem[];
  dropboxTemplates?: readonly RequestTemplateItem[];
  initialDropboxes?: readonly DropboxSummaryItem[];
  orgOptions?: readonly MatterOrgOption[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialMatterId?: string | null;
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

export function BulkDispatchTab({
  planTier,
  initialMatters = [],
  transferTemplates = [],
  dropboxTemplates = [],
  initialDropboxes = [],
  orgOptions = [],
  policiesSummary,
  initialMatterId = null,
}: BulkDispatchTabProps) {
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

  // Decrypted matters map
  const [decryptedMattersById, setDecryptedMattersById] = useState<
    Record<string, import("@/lib/crypto").MatterMetadataPayload>
  >({});

  // Outbound transfer mode controls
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

  // Dropbox invite mode controls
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

  // Dispatch execution & history state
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
        ? "Organization security policy overrode weaker template defaults (e.g., mandatory 2FA PIN, Burn After View, or TTL cap)."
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

    // Seed queued state for rows being dispatched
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
      `Dispatched ${successCount} of ${targetRows.length} recipient${targetRows.length === 1 ? "" : "s"}${failureCount > 0 ? ` (${failureCount} failed — you can retry failed rows below)` : ""}.`,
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

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Bounded Zero-Knowledge Bulk Dispatch"
        title="Bulk Client Dispatch"
        description="Send an encrypted secret or file bundle to up to 50 clients with unique per-recipient keys, or request client document uploads across a CSV list."
        actions={
          <div
            role="tablist"
            aria-label="Bulk dispatch mode"
            className="inline-flex rounded-md border border-border bg-surface-subtle p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={batchMode === "transfer"}
              disabled={isRunning}
              onClick={() => {
                setBatchMode("transfer");
                setSelectedTemplateId("");
                setPolicyClampedNotice(null);
              }}
              className={`cursor-pointer rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${batchMode === "transfer"
                ? "bg-elevated text-fg shadow-xs ring-1 ring-border-strong"
                : "text-muted hover:text-fg"
                }`}
            >
              Send files or secret
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={batchMode === "dropbox_invite"}
              disabled={isRunning}
              onClick={() => {
                setBatchMode("dropbox_invite");
                setSelectedTemplateId("");
                setPolicyClampedNotice(null);
              }}
              className={`cursor-pointer rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${batchMode === "dropbox_invite"
                ? "bg-elevated text-fg shadow-xs ring-1 ring-border-strong"
                : "text-muted hover:text-fg"
                }`}
            >
              Send dropbox invites
            </button>
          </div>
        }
      />

      <Card padding="lg">
        <form onSubmit={handleStartBatch} className="space-y-6">
          {/* Scope, Matter, Template & Private Batch Label */}
          <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4">
            {policyClampedNotice && (
              <AlertBanner variant="info">{policyClampedNotice}</AlertBanner>
            )}

            {activePolicy?.allowedRecipientDomains &&
              activePolicy.allowedRecipientDomains.length > 0 && (
                <AlertBanner variant="info">
                  Organization domain guardrail active: recipients must match{" "}
                  <span className="font-medium">
                    {activePolicy.allowedRecipientDomains.join(", ")}
                  </span>
                  .
                </AlertBanner>
              )}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {orgOptions.length > 0 && (
                <Select
                  id="bulk-org-select"
                  label="Workspace scope"
                  disabled={isRunning}
                  value={selectedOrgId}
                  onChange={(e) => handleOrgScopeChange(e.target.value)}
                >
                  <option value="">Personal workspace</option>
                  {orgOptions.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </Select>
              )}

              {scopedMatters.length > 0 && (
                <Select
                  id="bulk-matter-select"
                  label="Client matter (optional)"
                  disabled={isRunning}
                  value={selectedMatterId}
                  onChange={(e) => handleMatterChange(e.target.value)}
                >
                  <option value="">No matter attached</option>
                  {scopedMatters.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatMatterOptionLabel(m, effectiveDecryptedMatters)}
                    </option>
                  ))}
                </Select>
              )}

              {scopedTemplates.length > 0 && (
                <Select
                  id="bulk-template-select"
                  label="Apply template (optional)"
                  disabled={isRunning}
                  value={selectedTemplateId}
                  onChange={(e) => handleApplyTemplate(e.target.value)}
                >
                  <option value="">Custom settings</option>
                  {scopedTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </Select>
              )}

              <Input
                id="bulk-batch-label"
                label="Private batch label (encrypted)"
                labelAction={
                  !isUnlocked &&
                    (canUnlockWithPassword || canUnlockWithPasskeyPrf) ? (
                    <button
                      type="button"
                      onClick={openUnlockModal}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <LockIcon className="h-3 w-3" />
                      Unlock vault
                    </button>
                  ) : null
                }
                disabled={isRunning}
                value={batchLabel}
                maxLength={TRANSFER_LABEL_MAX_CHARS}
                placeholder="e.g. 2026 Q4 K-1 Packets"
                onChange={(e) => setBatchLabel(e.target.value)}
              />
            </div>
          </div>

          {/* Payload OR Dropbox Invite Target Configuration */}
          {batchMode === "transfer" ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-fg">
                    Shared encrypted payload
                  </h3>
                  <p className="text-xs text-muted">
                    Each recipient receives an independently encrypted copy with a unique Split-Key and MTK.
                  </p>
                </div>

                <div className="inline-flex rounded-md border border-border bg-surface-subtle p-1">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setPayloadMode("file")}
                    className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${payloadMode === "file"
                      ? "bg-surface text-fg shadow-xs"
                      : "text-muted hover:text-fg"
                      }`}
                  >
                    File bundle
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setPayloadMode("secret")}
                    className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${payloadMode === "secret"
                      ? "bg-surface text-fg shadow-xs"
                      : "text-muted hover:text-fg"
                      }`}
                  >
                    Text secret
                  </button>
                </div>
              </div>

              {payloadMode === "file" ? (
                <MultiFileDropzone
                  inputId="bulk-file-input"
                  files={selectedFiles}
                  maxTotalBytes={limits.maxTransferSizeBytes}
                  maxFiles={limits.maxFilesPerBundle}
                  disabled={isRunning}
                  onChange={setSelectedFiles}
                  onValidationError={(msg) => setRunError(msg)}
                  caption={`Up to ${limits.maxFilesPerBundle} files · Max ${formatBytes(limits.maxTransferSizeBytes)} per transfer`}
                />
              ) : (
                <Textarea
                  id="bulk-secret-textarea"
                  label="Shared secret or message"
                  labelAction={
                    <span className="font-mono text-xs text-muted">
                      {formatBytes(secretBytesLength)}
                    </span>
                  }
                  disabled={isRunning}
                  rows={5}
                  value={sharedSecretText}
                  placeholder="Enter secret instructions, access token, or encrypted notice..."
                  onChange={(e) => setSharedSecretText(e.target.value)}
                />
              )}

              {activePiiSummary &&
                activePiiSummary.hasFindings &&
                activePiiSignature &&
                dismissedPiiSig !== activePiiSignature && (
                  <PiiPreflightBanner
                    totalCount={activePiiSummary.totalCount}
                    byCategory={activePiiSummary.byCategory}
                    fileFindings={
                      payloadMode === "file" && activeFilePiiSummary
                        ? activeFilePiiSummary.fileFindings
                        : []
                    }
                    canMaskText={payloadMode === "secret"}
                    needsSecurityHardening={
                      !activeEffectivePinRequired ||
                      (!selectedPreset.burnAfterView &&
                        !activePolicy?.forceBurnAfterView)
                    }
                    onHardenSecurity={() => {
                      setPinEnabled(true);
                      setPresetId("burn");
                      setMaxDownloads(1);
                      setReminderOffsetHours("");
                    }}
                    onMaskText={() => {
                      const { maskedText } = maskPiiInText(sharedSecretText);
                      setSharedSecretText(maskedText);
                      setDismissedPiiSig(null);
                    }}
                    onDismiss={() => setDismissedPiiSig(activePiiSignature)}
                  />
                )}

              {/* Transfer Security Controls */}
              <div className="grid gap-4 rounded-xl border border-border bg-surface-subtle p-4 sm:grid-cols-2 lg:grid-cols-3">
                <Select
                  id="bulk-expiration-preset"
                  label="Expiration policy"
                  disabled={
                    isRunning || Boolean(activePolicy?.forceBurnAfterView)
                  }
                  value={presetId}
                  onChange={(e) =>
                    setPresetId(e.target.value as ExpirationPresetId)
                  }
                  hint={
                    activePolicy?.forceBurnAfterView
                      ? "Enforced by organization policy"
                      : undefined
                  }
                >
                  {EXPIRATION_PRESETS.filter(
                    (p) => p.burnAfterView || p.ttlSeconds <= activeMaxTtlSeconds,
                  ).map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label} — {preset.description}
                    </option>
                  ))}
                </Select>

                <Input
                  id="bulk-max-downloads"
                  label="Max downloads per recipient"
                  type="number"
                  min={1}
                  max={100}
                  disabled={
                    isRunning ||
                    selectedPreset.burnAfterView ||
                    Boolean(activePolicy?.forceBurnAfterView)
                  }
                  value={
                    selectedPreset.burnAfterView ||
                      activePolicy?.forceBurnAfterView
                      ? "1"
                      : maxDownloads === null
                        ? ""
                        : String(maxDownloads)
                  }
                  placeholder="Unlimited until expiry"
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    setMaxDownloads(
                      val === "" ? null : Math.max(1, Math.min(100, Number(val))),
                    );
                  }}
                />

                <div className="space-y-2">
                  <Switch
                    id="bulk-pin-switch"
                    label="Require 2FA PIN"
                    description={
                      activePolicy?.requirePin
                        ? "Mandatory under organization policy"
                        : "Use per-row CSV PIN or fallback PIN below"
                    }
                    checked={activeEffectivePinRequired}
                    disabled={isRunning || Boolean(activePolicy?.requirePin)}
                    onCheckedChange={setPinEnabled}
                  />
                  {activeEffectivePinRequired && (
                    <Input
                      id="bulk-shared-pin"
                      label="Fallback shared PIN (optional if CSV provides PINs)"
                      type="text"
                      monospace
                      disabled={isRunning}
                      value={sharedPin}
                      placeholder="6+ characters"
                      onChange={(e) => setSharedPin(e.target.value)}
                    />
                  )}
                </div>

                <Switch
                  id="bulk-attestation-switch"
                  label="Require cryptographic receipt attestation"
                  description="Recipients sign a SHA-256 receipt in their browser upon decrypting."
                  checked={requireAttestation}
                  disabled={isRunning}
                  onCheckedChange={setRequireAttestation}
                />
                <Switch
                  id="bulk-watermark-preview-switch"
                  label="Watermark browser previews"
                  description={
                    activePolicy?.enforceWatermarkPreview
                      ? "Enforced by your active organization security policy."
                      : "Stamp revealed text, PDF, and image previews in browser memory with a timestamped deterrent."
                  }
                  checked={Boolean(
                    activePolicy?.enforceWatermarkPreview || watermarkPreview,
                  )}
                  disabled={
                    isRunning || Boolean(activePolicy?.enforceWatermarkPreview)
                  }
                  onCheckedChange={setWatermarkPreview}
                />

                <Select
                  id="bulk-reminder-select"
                  label="Unviewed expiry reminder"
                  disabled={isRunning}
                  value={reminderOffsetHours}
                  onChange={(e) =>
                    setReminderOffsetHours(e.target.value as "" | "6" | "24")
                  }
                >
                  <option value="">No reminder</option>
                  <option value="6">6 hours before expiry</option>
                  <option value="24">24 hours before expiry</option>
                </Select>

                {reminderOffsetHours !== "" && (
                  <div className="space-y-2">
                    <Switch
                      id="bulk-reminder-recipient-switch"
                      label="Remind each recipient directly"
                      checked={reminderUseRecipientEmail}
                      disabled={isRunning}
                      onCheckedChange={setReminderUseRecipientEmail}
                    />
                    {!reminderUseRecipientEmail && (
                      <Input
                        id="bulk-reminder-fixed-email"
                        label="Reminder notification email"
                        type="email"
                        disabled={isRunning}
                        value={reminderFixedEmail}
                        placeholder="team@firm.com"
                        onChange={(e) => setReminderFixedEmail(e.target.value)}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-fg">
                    Dropbox request strategy
                  </h3>
                  <p className="text-xs text-muted">
                    Send unique invitation emails to a shared intake dropbox or provision an isolated dropbox per client.
                  </p>
                </div>

                <div className="inline-flex rounded-md border border-border bg-surface p-1">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setDropboxStrategy("per_client")}
                    className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${dropboxStrategy === "per_client"
                      ? "bg-elevated text-fg shadow-xs"
                      : "text-muted hover:text-fg"
                      }`}
                  >
                    New dropbox per client
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setDropboxStrategy("shared")}
                    className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${dropboxStrategy === "shared"
                      ? "bg-elevated text-fg shadow-xs"
                      : "text-muted hover:text-fg"
                      }`}
                  >
                    Existing shared dropbox
                  </button>
                </div>
              </div>

              {dropboxStrategy === "shared" ? (
                <Select
                  id="bulk-shared-dropbox-select"
                  label="Target active dropbox"
                  disabled={isRunning}
                  value={sharedDropboxId}
                  onChange={(e) => setSharedDropboxId(e.target.value)}
                >
                  <option value="">Select an active dropbox...</option>
                  {scopedDropboxes.map((box) => (
                    <option key={box.id} value={box.id}>
                      {box.title} ({box.submissionCount}/{box.maxSubmissions})
                    </option>
                  ))}
                </Select>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Input
                    id="bulk-dropbox-title"
                    label="Neutral dropbox title"
                    hint="Visible on the public upload page (avoid client PII)."
                    disabled={isRunning}
                    value={dropboxTitle}
                    onChange={(e) => setDropboxTitle(e.target.value)}
                  />
                  <Input
                    id="bulk-dropbox-size-mb"
                    label="Max size per upload (MiB)"
                    type="number"
                    min={1}
                    max={Math.round(limits.maxTransferSizeBytes / (1024 * 1024))}
                    disabled={isRunning}
                    value={String(dropboxMaxSizeMb)}
                    onChange={(e) =>
                      setDropboxMaxSizeMb(
                        Math.max(1, Number(e.target.value) || 1),
                      )
                    }
                  />
                  <Input
                    id="bulk-dropbox-max-submissions"
                    label="Max submissions per box"
                    type="number"
                    min={1}
                    max={100}
                    disabled={isRunning}
                    value={String(dropboxMaxSubmissions)}
                    onChange={(e) =>
                      setDropboxMaxSubmissions(
                        Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                      )
                    }
                  />
                  <Input
                    id="bulk-dropbox-ttl-days"
                    label="Dropbox window (days)"
                    type="number"
                    min={1}
                    max={7}
                    disabled={isRunning}
                    value={String(dropboxTtlDays)}
                    onChange={(e) =>
                      setDropboxTtlDays(
                        Math.max(1, Math.min(7, Number(e.target.value) || 1)),
                      )
                    }
                  />
                  {selectedOrgId && (
                    <Input
                      id="bulk-dropbox-quorum"
                      label="Quorum threshold (optional)"
                      type="number"
                      min={2}
                      max={10}
                      disabled={isRunning}
                      value={dropboxQuorum}
                      placeholder="No quorum (1 key)"
                      onChange={(e) => setDropboxQuorum(e.target.value)}
                    />
                  )}
                </div>
              )}

              <Input
                id="bulk-dropbox-note"
                label="Default invite note (overridden by CSV note column if present)"
                disabled={isRunning}
                maxLength={300}
                value={customInviteNote}
                placeholder="Please upload your signed engagement documents via this encrypted link."
                onChange={(e) => setCustomInviteNote(e.target.value)}
              />
            </div>
          )}

          {/* CSV / Editable Recipients Table */}
          <div className="border-t border-border pt-6">
            <BulkRecipientTable
              recipients={recipients}
              maxRecipients={limits.maxBatchRecipients}
              planTier={planTier}
              pinRequired={batchMode === "transfer" && activeEffectivePinRequired}
              sharedPin={sharedPin}
              allowedDomains={activePolicy?.allowedRecipientDomains}
              rowProgressByEmail={rowProgressByEmail}
              isRunning={isRunning}
              onRecipientsChange={setRecipients}
              onClearProgress={() => {
                setRowProgressByEmail({});
                setActiveBatchId(null);
              }}
            />
          </div>

          {isRunning && recipients.length > 0 && (
            <div className="space-y-2 rounded-xl border border-border bg-surface-subtle p-4">
              <div className="flex items-center justify-between text-xs font-medium text-fg">
                <span>
                  Running up to {DEFAULT_BULK_CONCURRENCY} client encryption workers...
                </span>
                <span>
                  {completedCount} / {recipients.length} processed
                </span>
              </div>
              <ProgressBar
                label="Dispatch progress"
                value={completedCount}
                max={recipients.length}
                variant="accent"
              />
            </div>
          )}

          {runError && <AlertBanner variant="danger">{runError}</AlertBanner>}
          {runSummary && (
            <AlertBanner
              variant={failedRowsCount > 0 ? "warning" : "success"}
              action={
                failedRowsCount > 0 && activeBatchId && !isRunning ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleRetryFailed()}
                  >
                    Retry failed ({failedRowsCount})
                  </Button>
                ) : undefined
              }
            >
              {runSummary}
            </AlertBanner>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <div className="flex items-center gap-2 text-xs text-muted">
              <Badge size="sm" variant="neutral">
                Max {Math.min(limits.maxBatchRecipients, MAX_BULK_RECIPIENTS_HARD_CAP)} / batch
              </Badge>
              <span>
                Every recipient gets independent Web Crypto AES-256-GCM keys &amp; zeroized RAM.
              </span>
            </div>

            <div className="flex items-center gap-2">
              {isRunning && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => abortControllerRef.current?.abort()}
                >
                  Stop remaining
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={isRunning}
                disabled={recipients.length === 0}
              >
                {batchMode === "transfer"
                  ? `Encrypt & dispatch (${recipients.length})`
                  : `Send dropbox invites (${recipients.length})`}
              </Button>
            </div>
          </div>
        </form>
      </Card>

      <BulkBatchHistoryPanel
        batches={batches}
        isLoading={batchesLoading}
        onRefresh={() => void fetchBatches()}
        onBatchesChange={setBatches}
      />
    </div>
  );
}
