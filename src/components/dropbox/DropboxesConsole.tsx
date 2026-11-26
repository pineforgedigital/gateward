"use client";

import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { ActiveDropboxesTab } from "@/components/dropbox/ActiveDropboxesTab";
import { CreateDropboxCard } from "@/components/dropbox/CreateDropboxCard";
import { DropboxDecryptedBundlePanel } from "@/components/dropbox/DropboxDecryptedBundlePanel";
import { InboundSubmissionsTab } from "@/components/dropbox/InboundSubmissionsTab";
import { QuorumCeremoniesTab } from "@/components/dropbox/QuorumCeremoniesTab";
import {
  normalizeChecklistDraftsToPayload,
  type ChecklistSlotDraft,
  type DropboxIntakeDraft,
  type DropboxTabId,
} from "@/components/dropbox/types";
import { useDropboxDecryption } from "@/components/dropbox/useDropboxDecryption";
import { TemplatesManager } from "@/components/templates/TemplatesManager";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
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
import type {
  ChecklistSlotStatus,
  DropboxIntakeField,
  DropboxSummaryItem,
  InboundTransferSummaryItem,
} from "@/lib/dropboxes/validation";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import {
  decryptAccessibleMatterLabels,
  formatMatterOptionLabel,
} from "@/lib/matters/client";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import type { ActiveOrgOption } from "@/lib/orgs/validation";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";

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
  const [showMoreOptions, setShowMoreOptions] = useState<boolean>(
    Boolean(
      initClamped &&
        (initClamped.quorumThreshold !== null ||
          initClamped.intakeSchema.length > 0 ||
          initClamped.checklistSlots.length > 0),
    ),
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
  const [unlockPassword, setUnlockPassword] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const {
    ceremonyKeysRef,
    decryptingId,
    decryptProgressLabel,
    activeCeremonyTransferId,
    ceremonyBusyKey,
    ceremoniesByTransfer,
    decryptedBundle,
    previewEntry,
    setPreviewEntry,
    wipeDecryptedRam,
    handleDownloadEntry,
    handleDownloadAllEntries,
    handleLoadCeremonies,
    handleStartCeremony,
    handleApproveCeremony,
    handleFinalizeCeremony,
    handleDecryptSubmission,
  } = useDropboxDecryption({
    userId,
    keysUnlocked,
    getPrivateKey,
    setInboundTransfers,
    setErrorMessage,
  });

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
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!keysUnlocked || !userId || initialMatters.length === 0) return;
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
        if (
          curMatter &&
          (curMatter.organization_id ?? "") !== tpl.organization_id
        ) {
          setSelectedMatterId("");
        }
      }
    }
    const orgPolicy = nextOrgId
      ? policiesSummary?.byOrgId[nextOrgId] ?? null
      : null;
    const clamped = clampTemplateDefaultsWithPolicy(tpl, orgPolicy);
    const targetOrg =
      activeOrganizations.find((o) => o.id === nextOrgId) ?? null;
    const targetPlanLimits = getPlanLimits(
      targetOrg ? targetOrg.ownerPlanTier : planTier,
    );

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
      Math.max(
        clamped.maxSubmissions ?? 10,
        clamped.checklistSlots.length || 1,
      ),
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
    if (
      clamped.quorumThreshold !== null ||
      clamped.intakeSchema.length > 0 ||
      clamped.checklistSlots.length > 0
    ) {
      setShowMoreOptions(true);
    }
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
            "Upgrade your Gateward plan for additional file request capacity.",
        );
        return;
      }

      if (!res.ok || !payload?.dropbox) {
        throw new Error(payload?.error ?? "Failed to create file request.");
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
        error instanceof Error ? error.message : "Failed to create file request.",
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
          err?.error ?? "Failed to update portal visibility.",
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
          : "Failed to update portal visibility.",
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
        throw new Error(err?.error ?? "Failed to close file request.");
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
        error instanceof Error ? error.message : "Failed to close file request.",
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
        "Could not unlock your account keys. Check your account password.",
      );
    } finally {
      setIsUnlocking(false);
    }
  }

  function handleLockKeys() {
    wipeDecryptedRam();
    lockKeys();
  }

  function handleOpenQuorumTab(transferId: string) {
    setActiveTab("quorum");
    void handleLoadCeremonies(transferId);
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
        throw new Error(err?.error ?? "Failed to delete submission.");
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
        error instanceof Error ? error.message : "Failed to delete submission.",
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
        throw new Error(
          payload?.error ?? "Failed to update document slot status.",
        );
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
          : "Failed to review document slot.",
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
      label: "Active Requests",
      badge: (
        <Badge variant="neutral" size="sm">
          {dropboxes.length}
        </Badge>
      ),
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
      label: "Received Files",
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
      label: "Team Approvals",
      badge: (
        <Badge variant="warning" size="sm">
          {quorumItems.length}
        </Badge>
      ),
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
      badge: (
        <Badge variant="neutral" size="sm">
          {templates.length}
        </Badge>
      ),
      content: (
        <TemplatesManager
          initialTemplates={templates}
          organizations={activeOrganizations.map((o) => ({
            id: o.id,
            name: o.name,
          }))}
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
        eyebrow="File Requests"
        title="Client Dropboxes & Document Intake"
        description="Create private upload links (/u/[id]) so clients can send documents safely without creating an account."
        actions={
          keysUnlocked ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status="unlocked" label="Account keys unlocked" />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleLockKeys}
                leftIcon={<LockIcon className="h-3.5 w-3.5" />}
              >
                Lock keys
              </Button>
            </div>
          ) : (
            <StatusBadge status="locked" label="Account keys locked" />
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
          if (
            nextPolicy?.maxTtlSeconds &&
            ttlSeconds > nextPolicy.maxTtlSeconds
          ) {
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
        showMoreOptions={showMoreOptions}
        onToggleMoreOptions={() => setShowMoreOptions((prev) => !prev)}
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
                  Unlock your account keys to open received files
                </p>
                <p className="text-xs text-muted">
                  Your key stays inside your browser only and clears
                  automatically when locked or closed.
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
                  Unlock with passkey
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
                  placeholder="Account password"
                  aria-label="Account password to unlock keys"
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
                  {isUnlocking ? "Unlocking..." : "Unlock keys"}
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

      <DropboxDecryptedBundlePanel
        keysUnlocked={keysUnlocked}
        decryptedBundle={decryptedBundle}
        previewEntry={previewEntry}
        onSelectPreview={setPreviewEntry}
        onDownloadEntry={handleDownloadEntry}
        onDownloadAll={handleDownloadAllEntries}
        onWipeRam={wipeDecryptedRam}
      />

      <Tabs
        items={tabItems}
        value={activeTab}
        onChange={(nextId) => setActiveTab(nextId as DropboxTabId)}
        ariaLabel="File Request Sections"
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
        eyebrow="Checklist review"
        title={
          replacementModalTarget
            ? `Request replacement for "${replacementModalTarget.slotLabel}"`
            : "Request replacement"
        }
        description="This lets your client upload a clearer or updated document into this slot without using extra upload capacity."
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
            This short note is shown on the public upload page so your client
            knows what to fix. Keep it generic and avoid sensitive details.
          </p>
        </div>
      </Modal>
    </div>
  );
}
