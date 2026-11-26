"use client";

import { useEffect, useRef, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  KeyIcon,
  LockIcon,
  Modal,
  ProgressBar,
  SectionHeader,
  StatusBadge,
  Tabs,
  UnlockIcon,
  type TabItem,
} from "@/components/ui";
import {
  type BundleFileEntry,
  combineShares,
  decodeBase64Url,
  decryptChunks,
  decryptMetadata,
  deriveTransferKeys,
  encodeBase64Url,
  extractFileSlices,
  generateIdentityKeyPair,
  normalizeTransferFiles,
  rewrapQuorumShareForCeremony,
  type ShamirShare,
  unwrapCeremonyQuorumShare,
  unwrapMtkForMember,
  unwrapMtkForRecipient,
  unwrapQuorumShareForMember,
  zeroByteBuffers,
} from "@/lib/crypto";
import type {
  ChecklistSlotStatus,
  DropboxIntakeField,
  DropboxSummaryItem,
  InboundTransferSummaryItem,
} from "@/lib/dropboxes/validation";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import type { ActiveOrgOption } from "@/lib/orgs/validation";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";
import { TemplatesManager } from "@/components/templates/TemplatesManager";
import { decryptAccessibleMatterLabels, formatMatterOptionLabel } from "@/lib/matters/client";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";
import { ActiveDropboxesTab } from "@/components/dropbox/ActiveDropboxesTab";
import { CreateDropboxCard } from "@/components/dropbox/CreateDropboxCard";
import { InboundSubmissionsTab } from "@/components/dropbox/InboundSubmissionsTab";
import { QuorumCeremoniesTab } from "@/components/dropbox/QuorumCeremoniesTab";
import {
  normalizeChecklistDraftsToPayload,
  type ChecklistSlotDraft,
  type DecryptedDropboxBundle,
  type DropboxIntakeDraft,
  type DropboxTabId,
  type TransferCeremonyState,
} from "@/components/dropbox/types";

interface DropboxesConsoleProps {
  initialDropboxes: DropboxSummaryItem[];
  initialInboundTransfers: InboundTransferSummaryItem[];
  activeOrganizations?: ActiveOrgOption[];
  initialMatters?: MatterListItem[];
  initialTemplates?: RequestTemplateItem[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialTemplateId?: string | null;
  initialMatterId?: string | null;
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  initialNowMs: number;
  planTier?: PlanTier;
}

export function DropboxesConsole({
  initialDropboxes,
  initialInboundTransfers,
  activeOrganizations = [],
  initialMatters = [],
  initialTemplates = [],
  policiesSummary,
  initialTemplateId = null,
  initialMatterId = null,
  accountKeys,
  initialNowMs,
  planTier = "free",
}: DropboxesConsoleProps) {
  const matchedInitMatter = initialMatterId
    ? initialMatters.find(
        (m) => m.id === initialMatterId && m.status === "active",
      ) ?? null
    : null;
  const matchedInitTemplate = initialTemplateId
    ? initialTemplates.find((t) => t.id === initialTemplateId) ?? null
    : null;
  const initOrgId = matchedInitMatter
    ? (matchedInitMatter.organization_id ?? "")
    : (matchedInitTemplate?.organization_id ?? "");
  const initClamped = matchedInitTemplate
    ? clampTemplateDefaultsWithPolicy(
        matchedInitTemplate,
        initOrgId ? policiesSummary?.byOrgId[initOrgId] ?? null : null,
      )
    : null;

  const [scopeOrgId, setScopeOrgId] = useState<string>(initOrgId);
  const [selectedMatterId, setSelectedMatterId] = useState<string>(
    matchedInitMatter?.id ?? "",
  );
  const [templates, setTemplates] =
    useState<RequestTemplateItem[]>(initialTemplates);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    matchedInitTemplate?.id ?? "",
  );
  const [policyClampedNotice, setPolicyClampedNotice] = useState<string | null>(
    initClamped?.clampedByPolicy
      ? "Organization security policy tightened template expiration defaults."
      : null,
  );
  const [decryptedMattersById, setDecryptedMattersById] = useState<
    Record<string, import("@/lib/crypto").MatterMetadataPayload>
  >({});

  const selectedOrg =
    activeOrganizations.find((org) => org.id === scopeOrgId) ?? null;
  const activeOrgPolicy = scopeOrgId
    ? policiesSummary?.byOrgId[scopeOrgId] ?? null
    : null;
  const effectivePlanTier: PlanTier = selectedOrg
    ? selectedOrg.ownerPlanTier
    : planTier;
  const limits = getPlanLimits(effectivePlanTier);
  const {
    userId,
    isUnlocked: keysUnlocked,
    canUnlockWithPasskeyPrf,
    openUnlockModal,
    getKek,
    getPrivateKey,
    unlockWithPassword,
    lockKeys,
  } = useVaultKey();

  const [activeTab, setActiveTab] = useState<DropboxTabId>("active");
  const [origin, setOrigin] = useState("");
  const [dropboxes, setDropboxes] =
    useState<DropboxSummaryItem[]>(initialDropboxes);
  const [inboundTransfers, setInboundTransfers] = useState<
    InboundTransferSummaryItem[]
  >(initialInboundTransfers);
  const [nowMs, setNowMs] = useState(initialNowMs);

  // Create dropbox form state
  const [title, setTitle] = useState(matchedInitTemplate?.name ?? "");
  const [maxSizeBytes, setMaxSizeBytes] = useState<number>(
    planTier === "free" ? 100 * 1024 * 1024 : 512 * 1024 * 1024,
  );
  const [maxSubmissions, setMaxSubmissions] = useState<number>(
    initClamped?.maxSubmissions ?? 10,
  );
  const [quorumThreshold, setQuorumThreshold] = useState<number | null>(
    initClamped?.quorumThreshold ?? null,
  );
  const [listedOnPortal, setListedOnPortal] = useState(false);
  const [reminderOffsetHours, setReminderOffsetHours] = useState<
    "" | "6" | "24"
  >("");
  const [reminderEmail, setReminderEmail] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState<number>(
    initClamped
      ? Math.min(initClamped.ttlSeconds, limits.maxTtlSeconds)
      : planTier === "free"
        ? 86400
        : 604800,
  );
  const [intakeDrafts, setIntakeDrafts] = useState<DropboxIntakeDraft[]>(
    initClamped
      ? initClamped.intakeSchema.map((f) => ({
          label: f.label,
          kind: f.kind,
          required: f.required,
        }))
      : [],
  );
  const [checklistDrafts, setChecklistDrafts] = useState<ChecklistSlotDraft[]>(
    initClamped
      ? initClamped.checklistSlots.map((s) => ({
          slotKey: s.slot_key,
          label: s.label,
          description: s.description ?? "",
          required: s.required,
        }))
      : [],
  );
  const [reviewBusySlotId, setReviewBusySlotId] = useState<string | null>(null);
  const [replacementModalTarget, setReplacementModalTarget] = useState<{
    dropboxId: string;
    slotId: string;
    slotLabel: string;
  } | null>(null);
  const [replacementNoteInput, setReplacementNoteInput] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);

  // Key unlock & decryption state
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const ceremonyKeysRef = useRef<Map<string, Uint8Array<ArrayBuffer>>>(
    new Map(),
  );
  const [unlockPassword, setUnlockPassword] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [decryptingId, setDecryptingId] = useState<string | null>(null);
  const [decryptProgressLabel, setDecryptProgressLabel] = useState<
    string | null
  >(null);
  const [activeCeremonyTransferId, setActiveCeremonyTransferId] = useState<
    string | null
  >(null);
  const [ceremonyBusyKey, setCeremonyBusyKey] = useState<string | null>(null);
  const [ceremoniesByTransfer, setCeremoniesByTransfer] = useState<
    Record<string, TransferCeremonyState>
  >({});
  const [decryptedBundle, setDecryptedBundle] =
    useState<DecryptedDropboxBundle | null>(null);
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setOrigin(window.location.origin);
      }
    });
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    const activeDownloadUrls = activeDownloadUrlsRef.current;
    const ceremonyKeys = ceremonyKeysRef.current;
    const clearRamBuffers = () => {
      for (const url of activeDownloadUrls) {
        URL.revokeObjectURL(url);
      }
      activeDownloadUrls.clear();
      if (decryptedChunksRef.current.length > 0) {
        zeroByteBuffers(decryptedChunksRef.current);
        decryptedChunksRef.current = [];
      }
      for (const buf of ceremonyKeys.values()) {
        buf.fill(0);
      }
      ceremonyKeys.clear();
    };

    window.addEventListener("pagehide", clearRamBuffers);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("pagehide", clearRamBuffers);
      clearRamBuffers();
    };
  }, []);

  useEffect(() => {
    if (!keysUnlocked) {
      if (decryptedChunksRef.current.length > 0) {
        zeroByteBuffers(decryptedChunksRef.current);
        decryptedChunksRef.current = [];
      }
      for (const buf of ceremonyKeysRef.current.values()) {
        buf.fill(0);
      }
      ceremonyKeysRef.current.clear();
      return;
    }

    if (!userId || initialMatters.length === 0) return;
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
  }, [keysUnlocked, userId, initialMatters, getKek, getPrivateKey]);

  const effectiveDecryptedMatters = keysUnlocked ? decryptedMattersById : {};

  function applyDropboxTemplate(tpl: RequestTemplateItem | null) {
    if (!tpl) {
      setSelectedTemplateId("");
      setPolicyClampedNotice(null);
      return;
    }
    const nextOrgId = tpl.organization_id ?? scopeOrgId;
    if (tpl.organization_id && tpl.organization_id !== scopeOrgId) {
      setScopeOrgId(tpl.organization_id);
      if (selectedMatterId) {
        const curMatter = initialMatters.find((m) => m.id === selectedMatterId);
        if (curMatter && (curMatter.organization_id ?? "") !== tpl.organization_id) {
          setSelectedMatterId("");
        }
      }
    }
    const orgPolicy = nextOrgId ? policiesSummary?.byOrgId[nextOrgId] ?? null : null;
    const clamped = clampTemplateDefaultsWithPolicy(tpl, orgPolicy);
    const targetOrg = activeOrganizations.find((o) => o.id === nextOrgId) ?? null;
    const targetPlanLimits = getPlanLimits(targetOrg ? targetOrg.ownerPlanTier : planTier);

    setSelectedTemplateId(tpl.id);
    if (!title.trim()) {
      setTitle(tpl.name);
    }
    const nextTtl = Math.min(clamped.ttlSeconds, targetPlanLimits.maxTtlSeconds);
    setTtlSeconds(nextTtl);
    if (reminderOffsetHours && nextTtl <= Number(reminderOffsetHours) * 3600) {
      setReminderOffsetHours("");
      setReminderEmail("");
    }
    setMaxSubmissions(
      Math.max(clamped.maxSubmissions ?? 10, clamped.checklistSlots.length || 1),
    );
    setQuorumThreshold(clamped.quorumThreshold ?? null);
    setIntakeDrafts(
      clamped.intakeSchema.map((f) => ({
        label: f.label,
        kind: f.kind,
        required: f.required,
      })),
    );
    setChecklistDrafts(
      clamped.checklistSlots.map((s) => ({
        slotKey: s.slot_key,
        label: s.label,
        description: s.description ?? "",
        required: s.required,
      })),
    );
    setPolicyClampedNotice(
      clamped.clampedByPolicy
        ? "Organization security policy tightened expiration defaults from this template."
        : null,
    );
    setActiveTab("active");
  }

  async function handleCreateDropbox(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!title.trim() || isCreating) return;

    setIsCreating(true);
    setErrorMessage(null);
    setUpgradeNotice(null);
    try {
      const seenKeys = new Set<string>();
      const intakeSchemaPayload: DropboxIntakeField[] = intakeDrafts
        .map((draft, idx) => {
          const label = draft.label.trim();
          const slug = label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "")
            .slice(0, 32);
          let key = slug || `field_${idx + 1}`;
          if (seenKeys.has(key)) {
            key = `${key.slice(0, 34)}_${idx + 1}`;
          }
          seenKeys.add(key);
          return {
            key,
            label,
            kind: draft.kind,
            required: draft.required,
          };
        })
        .filter((f) => f.label.length > 0);

      const checklistSlotsPayload =
        normalizeChecklistDraftsToPayload(checklistDrafts);

      const res = await fetch("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          organization_id: scopeOrgId || null,
          ...(selectedMatterId ? { matter_id: selectedMatterId } : {}),
          ...(scopeOrgId && quorumThreshold !== null
            ? { quorum_threshold: quorumThreshold }
            : {}),
          ...(scopeOrgId && listedOnPortal ? { listed_on_portal: true } : {}),
          ...(reminderOffsetHours !== "" && reminderEmail.trim()
            ? {
                reminder_offset_hours: Number(reminderOffsetHours),
                reminder_email: reminderEmail.trim(),
              }
            : {}),
          max_size_bytes: maxSizeBytes,
          max_submissions: Math.max(
            maxSubmissions,
            checklistSlotsPayload.length || 1,
          ),
          ttl_seconds: ttlSeconds,
          ...(intakeSchemaPayload.length > 0
            ? { intake_schema: intakeSchemaPayload }
            : {}),
          ...(checklistSlotsPayload.length > 0
            ? { checklist_slots: checklistSlotsPayload }
            : {}),
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        dropbox?: DropboxSummaryItem;
      } | null;

      if (res.status === 403 && payload?.error === "PLAN_UPGRADE_REQUIRED") {
        setUpgradeNotice(
          payload.message ??
            "Upgrade your Gateward plan for additional dropbox capacity.",
        );
        return;
      }

      if (!res.ok || !payload?.dropbox) {
        throw new Error(payload?.error ?? "Failed to create dropbox.");
      }

      setDropboxes((prev) => [payload.dropbox!, ...prev]);
      setTitle("");
      setQuorumThreshold(null);
      setListedOnPortal(false);
      setReminderOffsetHours("");
      setReminderEmail("");
      setIntakeDrafts([]);
      setChecklistDrafts([]);
      setActiveTab("active");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to create dropbox.",
      );
    } finally {
      setIsCreating(false);
    }
  }

  async function handleTogglePortalListing(dropboxId: string, listed: boolean) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/dropboxes/${dropboxId}/portal-listing`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listed_on_portal: listed }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? "Failed to update Firm Portal listing visibility.",
        );
      }

      setDropboxes((prev) =>
        prev.map((d) =>
          d.id === dropboxId ? { ...d, listedOnPortal: listed } : d,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to update Firm Portal listing visibility.",
      );
    }
  }

  async function handleCloseDropbox(dropboxId: string) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/dropboxes/${dropboxId}/close`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to close dropbox.");
      }

      setDropboxes((prev) =>
        prev.map((d) =>
          d.id === dropboxId
            ? { ...d, status: "closed", liveStatus: "closed" }
            : d,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to close dropbox.",
      );
    }
  }

  async function handleUnlockPrivateKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!accountKeys?.kdfSalt || !unlockPassword) return;

    setIsUnlocking(true);
    setErrorMessage(null);
    try {
      await unlockWithPassword({
        password: unlockPassword,
        kdfSaltB64: accountKeys.kdfSalt,
        encryptedPrivateKeyB64: accountKeys.encryptedPrivateKey,
      });
      setUnlockPassword("");
    } catch {
      setErrorMessage(
        "Could not unlock your private key. Check your account password.",
      );
    } finally {
      setIsUnlocking(false);
    }
  }

  function wipeDecryptedRam() {
    if (decryptedChunksRef.current.length > 0) {
      zeroByteBuffers(decryptedChunksRef.current);
      decryptedChunksRef.current = [];
    }
    setPreviewEntry(null);
    setDecryptedBundle(null);
  }

  function handleLockKeys() {
    wipeDecryptedRam();
    lockKeys();
  }

  function handleDownloadEntry(entry: BundleFileEntry) {
    if (!decryptedBundle) return;
    const slices = extractFileSlices(
      decryptedBundle.chunks,
      entry.byteOffset,
      entry.byteLength,
    );
    const blob = new Blob(slices, {
      type: entry.mimeType || "application/octet-stream",
    });
    const objectUrl = URL.createObjectURL(blob);
    activeDownloadUrlsRef.current.add(objectUrl);

    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = entry.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      activeDownloadUrlsRef.current.delete(objectUrl);
    }, 10_000);
  }

  function handleDownloadAllEntries() {
    if (!decryptedBundle) return;
    for (const entry of decryptedBundle.files) {
      handleDownloadEntry(entry);
    }
  }

  async function handleLoadCeremonies(transferId: string) {
    setActiveCeremonyTransferId(transferId);
    setErrorMessage(null);
    setCeremoniesByTransfer((prev) => ({
      ...prev,
      [transferId]: {
        loading: true,
        error: null,
        myEnvelope: prev[transferId]?.myEnvelope ?? null,
        ceremonies: prev[transferId]?.ceremonies ?? [],
      },
    }));

    try {
      const res = await fetch(
        `/api/transfers/${transferId}/quorum/ceremonies`,
        { cache: "no-store" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        my_envelope?: TransferCeremonyState["myEnvelope"];
        ceremonies?: TransferCeremonyState["ceremonies"];
      } | null;

      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to load quorum ceremonies.");
      }

      setCeremoniesByTransfer((prev) => ({
        ...prev,
        [transferId]: {
          loading: false,
          error: null,
          myEnvelope: data?.my_envelope ?? null,
          ceremonies: data?.ceremonies ?? [],
        },
      }));
    } catch (err) {
      setCeremoniesByTransfer((prev) => ({
        ...prev,
        [transferId]: {
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : "Failed to load quorum ceremonies.",
          myEnvelope: prev[transferId]?.myEnvelope ?? null,
          ceremonies: prev[transferId]?.ceremonies ?? [],
        },
      }));
    }
  }

  function handleOpenQuorumTab(transferId: string) {
    setActiveTab("quorum");
    void handleLoadCeremonies(transferId);
  }

  async function handleStartCeremony(transferId: string) {
    setCeremonyBusyKey(`start-${transferId}`);
    setErrorMessage(null);
    let ephemeralPriv: Uint8Array<ArrayBuffer> | null = null;
    try {
      const kp = await generateIdentityKeyPair();
      ephemeralPriv = kp.privateKeyPkcs8;
      const res = await fetch(
        `/api/transfers/${transferId}/quorum/ceremonies`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ceremony_public_key: encodeBase64Url(kp.publicKey),
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        ceremony?: { id: string };
      } | null;
      if (!res.ok || !data?.ceremony?.id) {
        throw new Error(data?.error ?? "Failed to initiate quorum ceremony.");
      }
      ceremonyKeysRef.current.set(data.ceremony.id, kp.privateKeyPkcs8);
      ephemeralPriv = null;
      await handleLoadCeremonies(transferId);
    } catch (err) {
      if (ephemeralPriv) ephemeralPriv.fill(0);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to initiate quorum ceremony.",
      );
    } finally {
      setCeremonyBusyKey(null);
    }
  }

  async function handleApproveCeremony(
    transferId: string,
    ceremonyId: string,
    ceremonyPublicKeyB64: string,
  ) {
    const myEnv = ceremoniesByTransfer[transferId]?.myEnvelope;
    const basePriv =
      getPrivateKey(myEnv?.recipient_key_version) ?? getPrivateKey();
    if (!basePriv || !userId || !myEnv) {
      setErrorMessage("Unlock your identity private key above first.");
      return;
    }

    setCeremonyBusyKey(`approve-${ceremonyId}`);
    setErrorMessage(null);
    let unwrappedShare: ShamirShare | null = null;
    try {
      unwrappedShare = await unwrapQuorumShareForMember(
        decodeBase64Url(myEnv.wrapped_share),
        decodeBase64Url(myEnv.ephemeral_public_key),
        basePriv,
        transferId,
        userId,
        myEnv.share_index,
      );
      const rewrapped = await rewrapQuorumShareForCeremony(
        unwrappedShare,
        decodeBase64Url(ceremonyPublicKeyB64),
        transferId,
        ceremonyId,
        userId,
      );
      const res = await fetch(
        `/api/transfers/${transferId}/quorum/ceremonies/${ceremonyId}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ephemeral_public_key: encodeBase64Url(rewrapped.ephemeralPublicKey),
            rewrapped_share: encodeBase64Url(rewrapped.rewrappedShare),
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to approve quorum ceremony.");
      }
      await handleLoadCeremonies(transferId);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to approve quorum ceremony.",
      );
    } finally {
      if (unwrappedShare) {
        unwrappedShare.data.fill(0);
      }
      setCeremonyBusyKey(null);
    }
  }

  async function handleFinalizeCeremony(
    item: InboundTransferSummaryItem,
    ceremonyId: string,
  ) {
    const ceremonyPrivKey = ceremonyKeysRef.current.get(ceremonyId);
    const myEnv = ceremoniesByTransfer[item.id]?.myEnvelope;
    const basePriv =
      getPrivateKey(myEnv?.recipient_key_version) ?? getPrivateKey();
    if (!ceremonyPrivKey || !basePriv || !userId) {
      setErrorMessage(
        "Ceremony ephemeral key is missing from RAM or vault is locked.",
      );
      return;
    }

    wipeDecryptedRam();
    setCeremonyBusyKey(`finalize-${ceremonyId}`);
    setDecryptingId(item.id);
    setDecryptProgressLabel("Finalizing quorum threshold & gathering shares...");
    setErrorMessage(null);

    const collectedShares: ShamirShare[] = [];
    let mtk: Uint8Array<ArrayBuffer> | null = null;
    try {
      const res = await fetch(
        `/api/transfers/${item.id}/quorum/ceremonies/${ceremonyId}/finalize`,
        { method: "POST" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        transfer_uuid?: string;
        encrypted_metadata?: string;
        initiator_envelope?: {
          ephemeral_public_key: string;
          wrapped_share: string;
          share_index: number;
          recipient_key_version: number;
        };
        approvals?: {
          approver_user_id: string;
          share_index: number;
          ephemeral_public_key: string;
          rewrapped_share: string;
        }[];
        download_urls?: string[];
      } | null;

      if (
        !res.ok ||
        !data?.transfer_uuid ||
        !data.encrypted_metadata ||
        !data.initiator_envelope ||
        !Array.isArray(data.approvals) ||
        !Array.isArray(data.download_urls)
      ) {
        throw new Error(
          data?.error ??
            `Failed to finalize quorum ceremony (HTTP ${res.status}).`,
        );
      }

      const initiatorPriv =
        getPrivateKey(data.initiator_envelope.recipient_key_version) ?? basePriv;
      const initiatorShare = await unwrapQuorumShareForMember(
        decodeBase64Url(data.initiator_envelope.wrapped_share),
        decodeBase64Url(data.initiator_envelope.ephemeral_public_key),
        initiatorPriv,
        data.transfer_uuid,
        userId,
        data.initiator_envelope.share_index,
      );
      collectedShares.push(initiatorShare);

      for (const approval of data.approvals) {
        const peerShare = await unwrapCeremonyQuorumShare(
          decodeBase64Url(approval.rewrapped_share),
          decodeBase64Url(approval.ephemeral_public_key),
          ceremonyPrivKey,
          data.transfer_uuid,
          ceremonyId,
          approval.approver_user_id,
        );
        collectedShares.push(peerShare);
      }

      mtk = combineShares(collectedShares);
      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        data.transfer_uuid,
      );
      const metadata = await decryptMetadata(
        decodeBase64Url(data.encrypted_metadata),
        metadataKey,
        data.transfer_uuid,
      );

      const urls = data.download_urls;
      const transferUuid = data.transfer_uuid;
      async function* fetchQuorumChunks(): AsyncGenerator<Uint8Array> {
        for (let i = 0; i < urls.length; i++) {
          const url = urls[i];
          if (!url) throw new Error(`Missing download URL for chunk ${i}.`);
          setDecryptProgressLabel(
            `Downloading & decrypting chunk ${i + 1} of ${urls.length}...`,
          );
          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Chunk ${i + 1} download failed (HTTP ${chunkRes.status}).`,
            );
          }
          yield new Uint8Array(await chunkRes.arrayBuffer());
        }
      }

      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of decryptChunks(fetchQuorumChunks(), {
        payloadKey,
        transferUuid,
        expectedChunkCount: metadata.chunkCount,
      })) {
        parts.push(part.plaintext);
      }

      const files = normalizeTransferFiles(
        metadata,
        `inbound-${item.id.slice(0, 8)}`,
      );
      decryptedChunksRef.current = parts;

      ceremonyPrivKey.fill(0);
      ceremonyKeysRef.current.delete(ceremonyId);
      setActiveCeremonyTransferId(null);

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === item.id
            ? {
                ...t,
                downloadCount: t.downloadCount + 1,
                liveStatus: "viewed",
              }
            : t,
        ),
      );
      setDecryptedBundle({
        transferId: item.id,
        files,
        totalSizeBytes: metadata.originalSizeBytes,
        chunks: parts,
        ...(metadata.intakeResponses && metadata.intakeResponses.length > 0
          ? { intakeResponses: metadata.intakeResponses }
          : {}),
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to finalize quorum ceremony.",
      );
    } finally {
      for (const s of collectedShares) {
        s.data.fill(0);
      }
      if (mtk) {
        mtk.fill(0);
      }
      setCeremonyBusyKey(null);
      setDecryptingId(null);
      setDecryptProgressLabel(null);
    }
  }

  async function handleDecryptSubmission(item: InboundTransferSummaryItem) {
    const privKey = getPrivateKey();
    if (!privKey) {
      setErrorMessage("Unlock your identity private key above first.");
      return;
    }

    wipeDecryptedRam();
    setDecryptingId(item.id);
    setDecryptProgressLabel("Requesting encrypted inbound payload...");
    setErrorMessage(null);

    let mtk: Uint8Array | null = null;
    try {
      const res = await fetch(`/api/transfers/${item.id}/decrypt-inbound`, {
        method: "POST",
      });

      if (res.status === 410) {
        setInboundTransfers((prev) =>
          prev.map((t) =>
            t.id === item.id
              ? { ...t, status: "expired", liveStatus: "expired" }
              : t,
          ),
        );
        throw new Error("This inbound submission has expired or been burned.");
      }

      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? `Failed to fetch inbound transfer (HTTP ${res.status}).`,
        );
      }

      const data = (await res.json()) as {
        transfer_uuid: string;
        wrap_mode?: "member" | "recipient";
        envelope_user_id?: string | null;
        recipient_key_version?: number;
        encrypted_metadata: string;
        ephemeral_public_key: string;
        wrapped_mtk: string;
        chunk_count: number;
        download_urls: string[];
      };

      const decryptKey = getPrivateKey(data.recipient_key_version) ?? privKey;
      mtk =
        data.wrap_mode === "member" && data.envelope_user_id
          ? await unwrapMtkForMember(
              decodeBase64Url(data.wrapped_mtk),
              decodeBase64Url(data.ephemeral_public_key),
              decryptKey,
              data.transfer_uuid,
              data.envelope_user_id,
            )
          : await unwrapMtkForRecipient(
              decodeBase64Url(data.wrapped_mtk),
              decodeBase64Url(data.ephemeral_public_key),
              decryptKey,
              data.transfer_uuid,
            );

      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        data.transfer_uuid,
      );

      const metadata = await decryptMetadata(
        decodeBase64Url(data.encrypted_metadata),
        metadataKey,
        data.transfer_uuid,
      );

      async function* fetchEncryptedChunks(): AsyncGenerator<Uint8Array> {
        for (let i = 0; i < data.download_urls.length; i++) {
          const url = data.download_urls[i];
          if (!url) {
            throw new Error(`Missing download URL for chunk ${i}.`);
          }
          setDecryptProgressLabel(
            `Downloading & decrypting chunk ${i + 1} of ${data.download_urls.length}...`,
          );
          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Chunk ${i + 1} download failed (HTTP ${chunkRes.status}).`,
            );
          }
          yield new Uint8Array(await chunkRes.arrayBuffer());
        }
      }

      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of decryptChunks(fetchEncryptedChunks(), {
        payloadKey,
        transferUuid: data.transfer_uuid,
        expectedChunkCount: metadata.chunkCount,
      })) {
        parts.push(part.plaintext);
      }

      const files = normalizeTransferFiles(
        metadata,
        `inbound-${item.id.slice(0, 8)}`,
      );
      decryptedChunksRef.current = parts;

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === item.id
            ? {
                ...t,
                downloadCount: t.downloadCount + 1,
                liveStatus: "viewed",
              }
            : t,
        ),
      );
      setDecryptedBundle({
        transferId: item.id,
        files,
        totalSizeBytes: metadata.originalSizeBytes,
        chunks: parts,
        ...(metadata.intakeResponses && metadata.intakeResponses.length > 0
          ? { intakeResponses: metadata.intakeResponses }
          : {}),
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to decrypt inbound submission.",
      );
    } finally {
      if (mtk) {
        mtk.fill(0);
      }
      setDecryptingId(null);
      setDecryptProgressLabel(null);
    }
  }

  async function handleBurnSubmission(transferId: string) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/transfers/${transferId}/burn`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to burn submission.");
      }

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === transferId
            ? {
                ...t,
                status: "burned",
                liveStatus: "burned",
                storagePurgedAt: new Date().toISOString(),
              }
            : t,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to burn submission.",
      );
    }
  }

  async function handleReviewChecklistSlot(
    dropboxId: string,
    slotId: string,
    decision: "approved" | "replacement_requested",
    reviewNote: string | null = null,
  ) {
    setReviewBusySlotId(slotId);
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/dropboxes/${dropboxId}/slots/${slotId}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision,
            ...(reviewNote && reviewNote.trim()
              ? { review_note: reviewNote.trim() }
              : {}),
          }),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        slot?: {
          id: string;
          status: ChecklistSlotStatus;
          reviewNote: string | null;
          reviewedAt: string | null;
          updatedAt: string;
        };
      } | null;

      if (!res.ok || !payload?.slot) {
        throw new Error(payload?.error ?? "Failed to update checklist slot status.");
      }

      const updated = payload.slot;
      setDropboxes((prev) =>
        prev.map((d) =>
          d.id === dropboxId
            ? {
                ...d,
                checklistSlots: (d.checklistSlots ?? []).map((s) =>
                  s.id === slotId
                    ? {
                        ...s,
                        status: updated.status,
                        reviewNote: updated.reviewNote,
                        reviewedAt: updated.reviewedAt,
                        updatedAt: updated.updatedAt,
                      }
                    : s,
                ),
              }
            : d,
        ),
      );
      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.checklistSlotId === slotId
            ? { ...t, checklistSlotStatus: updated.status }
            : t,
        ),
      );
      setReplacementModalTarget(null);
      setReplacementNoteInput("");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to review checklist slot.",
      );
    } finally {
      setReviewBusySlotId(null);
    }
  }

  const quorumItems = inboundTransfers.filter(
    (item) =>
      item.quorumThreshold !== null &&
      item.quorumThreshold >= 2 &&
      (item.liveStatus === "active" || item.liveStatus === "viewed"),
  );

  const tabItems: TabItem[] = [
    {
      id: "active",
      label: "Active Dropboxes",
      badge: <Badge variant="neutral" size="sm">{dropboxes.length}</Badge>,
      content: (
        <ActiveDropboxesTab
          dropboxes={dropboxes}
          origin={origin}
          nowMs={nowMs}
          reviewBusySlotId={reviewBusySlotId}
          onCloseDropbox={(id) => void handleCloseDropbox(id)}
          onTogglePortalListing={(id, listed) =>
            void handleTogglePortalListing(id, listed)
          }
          onApproveSlot={(dId, sId) =>
            void handleReviewChecklistSlot(dId, sId, "approved")
          }
          onRequestReplacementSlot={(dId, sId, slotLabel) => {
            setReplacementNoteInput("");
            setReplacementModalTarget({ dropboxId: dId, slotId: sId, slotLabel });
          }}
          onCopyError={setErrorMessage}
          onSwitchToInbound={() => setActiveTab("inbound")}
        />
      ),
    },
    {
      id: "inbound",
      label: "Inbound Submissions",
      badge: (
        <Badge variant="neutral" size="sm">
          {inboundTransfers.length}
        </Badge>
      ),
      content: (
        <InboundSubmissionsTab
          inboundTransfers={inboundTransfers}
          keysUnlocked={keysUnlocked}
          decryptingId={decryptingId}
          reviewBusySlotId={reviewBusySlotId}
          nowMs={nowMs}
          onDecryptSubmission={(item) => void handleDecryptSubmission(item)}
          onOpenQuorumTab={handleOpenQuorumTab}
          onBurnSubmission={(id) => void handleBurnSubmission(id)}
          onApproveSlot={(dId, sId) =>
            void handleReviewChecklistSlot(dId, sId, "approved")
          }
          onRequestReplacementSlot={(dId, sId, slotLabel) => {
            setReplacementNoteInput("");
            setReplacementModalTarget({ dropboxId: dId, slotId: sId, slotLabel });
          }}
        />
      ),
    },
    {
      id: "quorum",
      label: "Quorum Ceremonies",
      badge: <Badge variant="warning" size="sm">{quorumItems.length}</Badge>,
      content: (
        <QuorumCeremoniesTab
          quorumItems={quorumItems}
          userId={userId}
          keysUnlocked={keysUnlocked}
          nowMs={nowMs}
          activeCeremonyTransferId={activeCeremonyTransferId}
          ceremoniesByTransfer={ceremoniesByTransfer}
          ceremonyBusyKey={ceremonyBusyKey}
          hasLocalCeremonyKey={(cId) => ceremonyKeysRef.current.has(cId)}
          onLoadCeremonies={(tId) => void handleLoadCeremonies(tId)}
          onStartCeremony={(tId) => void handleStartCeremony(tId)}
          onApproveCeremony={(tId, cId, pk) =>
            void handleApproveCeremony(tId, cId, pk)
          }
          onFinalizeCeremony={(item, cId) =>
            void handleFinalizeCeremony(item, cId)
          }
        />
      ),
    },
    {
      id: "templates",
      label: "Templates",
      badge: <Badge variant="neutral" size="sm">{templates.length}</Badge>,
      content: (
        <TemplatesManager
          initialTemplates={templates}
          organizations={activeOrganizations.map((o) => ({ id: o.id, name: o.name }))}
          activeMatterId={selectedMatterId || undefined}
          defaultTargetKind="dropbox"
          onTemplatesChanged={(next) =>
            setTemplates(next.filter((t) => t.target_kind === "dropbox"))
          }
          onUseTemplate={(tpl) => applyDropboxTemplate(tpl)}
        />
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Inbound Collection"
        title="Zero-Knowledge Dropboxes & Client Intake"
        description="Generate accountless /u/[id] collection portals bound to your X25519 identity key or team quorum."
        actions={
          keysUnlocked ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status="unlocked" label="Identity Key Unlocked" />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleLockKeys}
                leftIcon={<LockIcon className="h-3.5 w-3.5" />}
              >
                Lock Keys
              </Button>
            </div>
          ) : (
            <StatusBadge status="locked" label="Identity Key Locked" />
          )
        }
      />

      <CreateDropboxCard
        title={title}
        onTitleChange={setTitle}
        scopeOrgId={scopeOrgId}
        onScopeOrgChange={(nextOrgId) => {
          setScopeOrgId(nextOrgId);
          setQuorumThreshold(null);
          setListedOnPortal(false);
          if (selectedMatterId) {
            const m = initialMatters.find((x) => x.id === selectedMatterId);
            if (m && (m.organization_id ?? "") !== nextOrgId) {
              setSelectedMatterId("");
            }
          }
          const nextPolicy = nextOrgId
            ? policiesSummary?.byOrgId[nextOrgId] ?? null
            : null;
          if (nextPolicy?.maxTtlSeconds && ttlSeconds > nextPolicy.maxTtlSeconds) {
            setTtlSeconds(nextPolicy.maxTtlSeconds);
            setPolicyClampedNotice(
              "Organization security policy capped dropbox expiration lifetime.",
            );
          }
        }}
        activeOrganizations={activeOrganizations}
        selectedOrg={selectedOrg}
        selectedMatterId={selectedMatterId}
        onMatterChange={(nextMatterId) => {
          setSelectedMatterId(nextMatterId);
          const m = initialMatters.find((x) => x.id === nextMatterId);
          if (m && (m.organization_id ?? "") !== scopeOrgId) {
            setScopeOrgId(m.organization_id ?? "");
            setQuorumThreshold(null);
          }
        }}
        matterOptions={initialMatters
          .filter(
            (m) =>
              m.status === "active" && (m.organization_id ?? "") === scopeOrgId,
          )
          .map((m) => ({
            id: m.id,
            label: formatMatterOptionLabel(m, effectiveDecryptedMatters),
            matter: m,
          }))}
        templates={templates}
        selectedTemplateId={selectedTemplateId}
        onTemplateSelect={(id) =>
          applyDropboxTemplate(templates.find((t) => t.id === id) ?? null)
        }
        policyClampedNotice={policyClampedNotice}
        maxTtlPolicySeconds={activeOrgPolicy?.maxTtlSeconds ?? null}
        maxSizeBytes={maxSizeBytes}
        onMaxSizeBytesChange={setMaxSizeBytes}
        ttlSeconds={ttlSeconds}
        onTtlSecondsChange={(nextTtl) => {
          setTtlSeconds(nextTtl);
          if (
            reminderOffsetHours &&
            nextTtl <= Number(reminderOffsetHours) * 3600
          ) {
            setReminderOffsetHours("");
            setReminderEmail("");
          }
        }}
        maxSubmissions={maxSubmissions}
        onMaxSubmissionsChange={setMaxSubmissions}
        quorumThreshold={quorumThreshold}
        onQuorumThresholdChange={setQuorumThreshold}
        listedOnPortal={listedOnPortal}
        onListedOnPortalChange={setListedOnPortal}
        reminderOffsetHours={reminderOffsetHours}
        onReminderOffsetHoursChange={setReminderOffsetHours}
        reminderEmail={reminderEmail}
        onReminderEmailChange={setReminderEmail}
        intakeDrafts={intakeDrafts}
        onAddIntakeDraft={() =>
          setIntakeDrafts((prev) => [
            ...prev,
            { label: "", kind: "text", required: false },
          ])
        }
        onUpdateIntakeDraft={(idx, patch) =>
          setIntakeDrafts((prev) =>
            prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)),
          )
        }
        onRemoveIntakeDraft={(idx) =>
          setIntakeDrafts((prev) => prev.filter((_, i) => i !== idx))
        }
        checklistDrafts={checklistDrafts}
        onAddChecklistDraft={() =>
          setChecklistDrafts((prev) => [
            ...prev,
            { label: "", description: "", required: true },
          ])
        }
        onUpdateChecklistDraft={(idx, patch) =>
          setChecklistDrafts((prev) =>
            prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
          )
        }
        onMoveChecklistDraft={(idx, delta) =>
          setChecklistDrafts((prev) => {
            const target = idx + delta;
            if (target < 0 || target >= prev.length) return prev;
            const next = [...prev];
            const [moved] = next.splice(idx, 1);
            if (moved) next.splice(target, 0, moved);
            return next;
          })
        }
        onRemoveChecklistDraft={(idx) =>
          setChecklistDrafts((prev) => prev.filter((_, i) => i !== idx))
        }
        limits={limits}
        isCreating={isCreating}
        upgradeNotice={upgradeNotice}
        onSubmit={(e) => void handleCreateDropbox(e)}
      />

      {errorMessage && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMessage(null)}>
          {errorMessage}
        </AlertBanner>
      )}

      {!keysUnlocked && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <KeyIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-fg">
                  Unlock your X25519 identity key to decrypt inbound files
                </p>
                <p className="text-xs text-muted">
                  Your private key is decrypted strictly in browser RAM and
                  automatically purged when locked or on tab close.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canUnlockWithPasskeyPrf && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={openUnlockModal}
                  leftIcon={<UnlockIcon className="h-3.5 w-3.5" />}
                >
                  Unlock with Passkey
                </Button>
              )}
              <form
                onSubmit={(e) => void handleUnlockPrivateKey(e)}
                className="flex flex-wrap items-center gap-2"
              >
                <Input
                  type="password"
                  required
                  value={unlockPassword}
                  onChange={(e) => setUnlockPassword(e.target.value)}
                  placeholder="Account password to unlock X25519 key"
                  aria-label="Account password to unlock X25519 key"
                  wrapperClassName="w-64"
                  className="py-1.5 text-xs"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isUnlocking}
                  disabled={!accountKeys?.kdfSalt}
                >
                  {isUnlocking ? "Unlocking..." : "Unlock Private Key"}
                </Button>
              </form>
            </div>
          </CardContent>
        </Card>
      )}

      {decryptProgressLabel && (
        <Card>
          <CardContent>
            <ProgressBar
              label={decryptProgressLabel}
              indeterminate
              variant="accent"
            />
          </CardContent>
        </Card>
      )}

      {keysUnlocked && decryptedBundle && (
        <Card className="border-accent/40">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs text-accent">
                AES-256-GCM integrity verified · {decryptedBundle.files.length}{" "}
                {decryptedBundle.files.length === 1 ? "file" : "files"} in RAM (
                {formatBytes(decryptedBundle.totalSizeBytes)})
              </p>
              <CardTitle className="mt-0.5 font-mono text-xs text-muted">
                Transfer {decryptedBundle.transferId}
              </CardTitle>
            </div>
            <div className="flex items-center gap-2">
              {decryptedBundle.files.length > 1 && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleDownloadAllEntries}
                >
                  Download All
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={wipeDecryptedRam}
              >
                Wipe RAM
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-3">
            {decryptedBundle.intakeResponses &&
              decryptedBundle.intakeResponses.length > 0 && (
                <dl className="grid gap-3 rounded-md border border-border bg-canvas p-3.5 text-xs sm:grid-cols-2">
                  {decryptedBundle.intakeResponses.map((resp) => (
                    <div key={resp.key}>
                      <dt className="font-mono text-[11px] text-muted uppercase">
                        {resp.label}
                      </dt>
                      <dd className="mt-0.5 whitespace-pre-wrap text-fg">
                        {resp.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

            <ul className="divide-y divide-border rounded-md border border-border bg-canvas">
              {decryptedBundle.files.map((entry, idx) => {
                const previewInfo = classifyPreviewableFile(
                  entry.name,
                  entry.mimeType,
                  entry.size,
                );
                const canPreview = previewInfo.kind !== "unsupported";

                return (
                  <li
                    key={`${entry.name}-${entry.byteOffset}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-fg">{entry.name}</p>
                      <p className="font-mono text-[11px] text-muted">
                        {formatBytes(entry.size)}
                        {canPreview
                          ? ` · ${previewInfo.label} previewable`
                          : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {canPreview && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setPreviewEntry(entry)}
                        >
                          Preview in RAM
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => handleDownloadEntry(entry)}
                      >
                        Download
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      <FilePreviewModal
        file={keysUnlocked ? previewEntry : null}
        decryptedChunks={
          keysUnlocked && decryptedBundle ? decryptedBundle.chunks : null
        }
        onClose={() => setPreviewEntry(null)}
        onDownload={handleDownloadEntry}
      />

      <Tabs
        items={tabItems}
        value={activeTab}
        onChange={(nextId) => setActiveTab(nextId as DropboxTabId)}
        ariaLabel="Dropbox Console Sections"
      />

      <Modal
        isOpen={replacementModalTarget !== null}
        onClose={() => {
          if (!reviewBusySlotId) {
            setReplacementModalTarget(null);
            setReplacementNoteInput("");
          }
        }}
        preventClose={Boolean(reviewBusySlotId)}
        eyebrow="Checklist slot review"
        title={
          replacementModalTarget
            ? `Request replacement for "${replacementModalTarget.slotLabel}"`
            : "Request replacement"
        }
        description="This lets your client upload a clearer or updated document into this slot without consuming extra submission capacity."
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={Boolean(reviewBusySlotId)}
              onClick={() => {
                setReplacementModalTarget(null);
                setReplacementNoteInput("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={Boolean(reviewBusySlotId)}
              onClick={() => {
                if (!replacementModalTarget) return;
                void handleReviewChecklistSlot(
                  replacementModalTarget.dropboxId,
                  replacementModalTarget.slotId,
                  "replacement_requested",
                  replacementNoteInput,
                );
              }}
            >
              Request replacement
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Input
            id="replacement-review-note"
            label="Optional short guidance note (240 chars max)"
            maxLength={240}
            value={replacementNoteInput}
            onChange={(e) => setReplacementNoteInput(e.target.value)}
            placeholder="e.g., Page 2 signature was cut off; please re-scan."
          />
          <p className="text-xs leading-relaxed text-muted">
            This short note is displayed on the public upload link so your client knows what to fix. Keep it generic and do not include sensitive personal information.
          </p>
        </div>
      </Modal>
    </div>
  );
}
