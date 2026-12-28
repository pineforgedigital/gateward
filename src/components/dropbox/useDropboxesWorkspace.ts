"use client";

import { useEffect, useRef, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  normalizeChecklistDraftsToPayload,
  type ChecklistSlotDraft,
  type DropboxIntakeDraft,
  type DropboxTabId,
} from "@/components/dropbox/types";
import { useDropboxDecryption } from "@/components/dropbox/useDropboxDecryption";
import { useToast } from "@/components/ui";
import type { MatterMetadataPayload } from "@/lib/crypto";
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
  type DropboxReminderScheduleSummary,
  filterValidChaseOffsetsForTtl,
} from "@/lib/reminders/constants";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";

export interface UseDropboxesWorkspaceParams {
  initialDropboxes: DropboxSummaryItem[];
  initialInboundTransfers: InboundTransferSummaryItem[];
  activeOrganizations: ActiveOrgOption[];
  initialMatters: MatterListItem[];
  initialTemplates: RequestTemplateItem[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialTemplateId: string | null;
  initialMatterId: string | null;
  initialTab?: DropboxTabId;
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  initialNowMs: number;
  planTier: PlanTier;
}

export function useDropboxesWorkspace({
  initialDropboxes,
  initialInboundTransfers,
  activeOrganizations,
  initialMatters,
  initialTemplates,
  policiesSummary,
  initialTemplateId,
  initialMatterId,
  initialTab = "active",
  accountKeys,
  initialNowMs,
  planTier,
}: UseDropboxesWorkspaceParams) {
  const toast = useToast();
  const lastRefreshMsRef = useRef(0);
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
    Record<string, MatterMetadataPayload>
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

  const [activeTab, setActiveTab] = useState<DropboxTabId>(initialTab);
  const [origin, setOrigin] = useState("");
  const [dropboxes, setDropboxes] =
    useState<DropboxSummaryItem[]>(initialDropboxes);
  const [lastCreatedDropbox, setLastCreatedDropbox] =
    useState<DropboxSummaryItem | null>(null);
  const [inboundTransfers, setInboundTransfers] = useState<
    InboundTransferSummaryItem[]
  >(initialInboundTransfers);
  const [nowMs, setNowMs] = useState(initialNowMs);

  useEffect(() => {
    let cancelled = false;

    async function refreshOnReturn() {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastRefreshMsRef.current < 3_000) return;
      lastRefreshMsRef.current = now;
      try {
        const res = await fetch("/api/dropboxes", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => null)) as {
          dropboxes?: DropboxSummaryItem[];
          inbound_transfers?: InboundTransferSummaryItem[];
        } | null;
        if (cancelled || !data) return;
        if (Array.isArray(data.dropboxes)) {
          setDropboxes(data.dropboxes);
        }
        if (Array.isArray(data.inbound_transfers)) {
          setInboundTransfers(data.inbound_transfers);
        }
        setNowMs(Date.now());
      } catch {
        // Ignore transient background refresh errors cleanly
      }
    }

    function handleReturn() {
      void refreshOnReturn();
    }

    document.addEventListener("visibilitychange", handleReturn);
    window.addEventListener("focus", handleReturn);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleReturn);
      window.removeEventListener("focus", handleReturn);
    };
  }, []);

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
  const [allowPartialSubmission, setAllowPartialSubmission] = useState(true);
  const [renamePattern, setRenamePattern] = useState("");
  const [reminderOffsetsHours, setReminderOffsetsHours] = useState<number[]>(
    [],
  );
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
          instructions: s.instructions ?? "",
          acceptedExtensionsInput: s.accepted_extensions?.join(", ") ?? "",
          strictExtensions: Boolean(s.strict_extensions),
          renamePattern: s.rename_pattern ?? "",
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
  const [chaseBusyDropboxId, setChaseBusyDropboxId] = useState<string | null>(
    null,
  );
  const [controlBusyDropboxId, setControlBusyDropboxId] = useState<
    string | null
  >(null);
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

  const effectiveDecryptedMatters = keysUnlocked ? decryptedMattersById : {};

  const decryption = useDropboxDecryption({
    userId,
    keysUnlocked,
    getPrivateKey,
    decryptedMattersById: effectiveDecryptedMatters,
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
    const validOffsets = filterValidChaseOffsetsForTtl(
      reminderOffsetsHours,
      nextTtl,
    );
    if (validOffsets.length !== reminderOffsetsHours.length) {
      setReminderOffsetsHours(validOffsets);
      if (validOffsets.length === 0) {
        setReminderEmail("");
      }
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
        instructions: s.instructions ?? "",
        acceptedExtensionsInput: s.accepted_extensions?.join(", ") ?? "",
        strictExtensions: Boolean(s.strict_extensions),
        renamePattern: s.rename_pattern ?? "",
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

  function handleScopeOrgChange(nextOrgId: string) {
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
  }

  function handleMatterChange(nextMatterId: string) {
    setSelectedMatterId(nextMatterId);
    const m = initialMatters.find((x) => x.id === nextMatterId);
    if (m && (m.organization_id ?? "") !== scopeOrgId) {
      setScopeOrgId(m.organization_id ?? "");
      setQuorumThreshold(null);
    }
  }

  function handleTtlSecondsChange(nextTtl: number) {
    setTtlSeconds(nextTtl);
    const validOffsets = filterValidChaseOffsetsForTtl(
      reminderOffsetsHours,
      nextTtl,
    );
    if (validOffsets.length !== reminderOffsetsHours.length) {
      setReminderOffsetsHours(validOffsets);
      if (validOffsets.length === 0) {
        setReminderEmail("");
      }
    }
  }

  function handleToggleReminderOffset(offsetHours: number) {
    setReminderOffsetsHours((prev) => {
      const exists = prev.includes(offsetHours);
      const next = exists
        ? prev.filter((o) => o !== offsetHours)
        : [...prev, offsetHours].sort((a, b) => b - a);
      if (next.length === 0) {
        setReminderEmail("");
      }
      return next;
    });
  }

  function handleAddIntakeDraft() {
    setIntakeDrafts((prev) => [
      ...prev,
      { label: "", kind: "text", required: false },
    ]);
  }

  function handleUpdateIntakeDraft(
    idx: number,
    patch: Partial<DropboxIntakeDraft>,
  ) {
    setIntakeDrafts((prev) =>
      prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)),
    );
  }

  function handleRemoveIntakeDraft(idx: number) {
    setIntakeDrafts((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleAddChecklistDraft() {
    setChecklistDrafts((prev) => [
      ...prev,
      {
        label: "",
        description: "",
        instructions: "",
        acceptedExtensionsInput: "",
        strictExtensions: false,
        renamePattern: "",
        required: true,
      },
    ]);
  }

  function handleUpdateChecklistDraft(
    idx: number,
    patch: Partial<ChecklistSlotDraft>,
  ) {
    setChecklistDrafts((prev) =>
      prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    );
  }

  function handleMoveChecklistDraft(idx: number, delta: number) {
    setChecklistDrafts((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  }

  function handleRemoveChecklistDraft(idx: number) {
    setChecklistDrafts((prev) => prev.filter((_, i) => i !== idx));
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
          allow_partial_submission: allowPartialSubmission,
          ...(renamePattern.trim()
            ? { rename_pattern: renamePattern.trim() }
            : {}),
          ...(reminderOffsetsHours.length > 0 && reminderEmail.trim()
            ? {
                reminder_offsets_hours: reminderOffsetsHours,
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
      setLastCreatedDropbox(payload.dropbox!);
      setTitle("");
      setQuorumThreshold(null);
      setListedOnPortal(false);
      setAllowPartialSubmission(true);
      setRenamePattern("");
      setReminderOffsetsHours([]);
      setReminderEmail("");
      setIntakeDrafts([]);
      setChecklistDrafts([]);
      setActiveTab("active");
      toast.success(
        "File Request created",
        `Upload link ready for "${payload.dropbox!.title}".`,
      );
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
            ? {
                ...d,
                status: "closed",
                liveStatus: "closed",
                reminderSchedules: (d.reminderSchedules ?? []).map((s) =>
                  s.status === "pending"
                    ? { ...s, status: "cancelled" }
                    : s,
                ),
              }
            : d,
        ),
      );
      toast.info(
        "File Request closed",
        "New client uploads on this link are now stopped.",
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to close file request.",
      );
    }
  }

  async function handleToggleDropboxStatus(
    dropboxId: string,
    nextStatus: "active" | "paused",
  ) {
    setControlBusyDropboxId(dropboxId);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/dropboxes/${dropboxId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        status?: string;
        live_status?: DropboxSummaryItem["liveStatus"];
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error ?? "Failed to update file request status.",
        );
      }

      setDropboxes((prev) =>
        prev.map((d) =>
          d.id === dropboxId
            ? {
                ...d,
                status: payload.status ?? nextStatus,
                liveStatus: payload.live_status ?? nextStatus,
              }
            : d,
        ),
      );
      toast.success(
        nextStatus === "paused" ? "Intake paused" : "Intake resumed",
        nextStatus === "paused"
          ? "Clients cannot upload until you resume."
          : "Upload link is accepting client files again.",
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to update file request status.",
      );
    } finally {
      setControlBusyDropboxId(null);
    }
  }

  async function handleCloneDropbox(dropboxId: string) {
    setControlBusyDropboxId(dropboxId);
    setErrorMessage(null);
    setUpgradeNotice(null);
    try {
      const res = await fetch(`/api/dropboxes/${dropboxId}/clone`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        code?: string;
        dropbox?: DropboxSummaryItem;
      } | null;
      if (res.status === 402 && payload?.code === "PLAN_UPGRADE_REQUIRED") {
        setUpgradeNotice(
          payload.error ?? "Plan upgrade required to clone this File Request.",
        );
        return;
      }
      if (!res.ok || !payload?.dropbox) {
        throw new Error(payload?.error ?? "Failed to clone file request.");
      }

      setDropboxes((prev) => [payload.dropbox!, ...prev]);
      setLastCreatedDropbox(payload.dropbox);
      toast.success(
        "File Request cloned",
        `Created "${payload.dropbox.title}" with the same checklist settings.`,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to clone file request.",
      );
    } finally {
      setControlBusyDropboxId(null);
    }
  }

  async function handleUpdateChase(
    dropboxId: string,
    action: "pause" | "resume" | "cancel",
  ) {
    setChaseBusyDropboxId(dropboxId);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/dropboxes/${dropboxId}/chase`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        chase_enabled?: boolean;
        chase_paused_at?: string | null;
        chase_cancelled_at?: string | null;
        reminder_schedules?: DropboxReminderScheduleSummary[];
      } | null;

      if (!res.ok || !payload) {
        throw new Error(
          payload?.error ?? "Failed to update Auto-Chase reminders.",
        );
      }

      setDropboxes((prev) =>
        prev.map((d) =>
          d.id === dropboxId
            ? {
                ...d,
                chaseEnabled: payload.chase_enabled ?? d.chaseEnabled,
                chasePausedAt: payload.chase_paused_at ?? null,
                chaseCancelledAt: payload.chase_cancelled_at ?? null,
                reminderSchedules:
                  payload.reminder_schedules ?? d.reminderSchedules,
              }
            : d,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to update Auto-Chase reminders.",
      );
    } finally {
      setChaseBusyDropboxId(null);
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
    decryption.wipeDecryptedRam();
    lockKeys();
  }

  function handleOpenQuorumTab(transferId: string) {
    setActiveTab("quorum");
    void decryption.handleLoadCeremonies(transferId);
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
      toast.success("Submission deleted", "Encrypted submission permanently removed.");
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

  function openReplacementModal(
    dropboxId: string,
    slotId: string,
    slotLabel: string,
  ) {
    setReplacementNoteInput("");
    setReplacementModalTarget({ dropboxId, slotId, slotLabel });
  }

  function closeReplacementModal() {
    if (!reviewBusySlotId) {
      setReplacementModalTarget(null);
      setReplacementNoteInput("");
    }
  }

  const matterOptions = initialMatters
    .filter(
      (m) => m.status === "active" && (m.organization_id ?? "") === scopeOrgId,
    )
    .map((m) => ({
      id: m.id,
      label: formatMatterOptionLabel(m, effectiveDecryptedMatters),
      matter: m,
    }));

  const quorumItems = inboundTransfers.filter(
    (item) =>
      item.quorumThreshold !== null &&
      item.quorumThreshold >= 2 &&
      (item.liveStatus === "active" || item.liveStatus === "viewed"),
  );

  return {
    userId,
    keysUnlocked,
    canUnlockWithPasskeyPrf,
    openUnlockModal,
    activeTab,
    setActiveTab,
    origin,
    dropboxes,
    inboundTransfers,
    nowMs,
    scopeOrgId,
    selectedOrg,
    selectedMatterId,
    matterOptions,
    templates,
    setTemplates,
    selectedTemplateId,
    policyClampedNotice,
    activeOrgPolicy,
    limits,
    title,
    setTitle,
    maxSizeBytes,
    setMaxSizeBytes,
    ttlSeconds,
    maxSubmissions,
    setMaxSubmissions,
    quorumThreshold,
    setQuorumThreshold,
    listedOnPortal,
    setListedOnPortal,
    allowPartialSubmission,
    setAllowPartialSubmission,
    renamePattern,
    setRenamePattern,
    reminderOffsetsHours,
    handleToggleReminderOffset,
    reminderEmail,
    setReminderEmail,
    intakeDrafts,
    checklistDrafts,
    showMoreOptions,
    setShowMoreOptions,
    reviewBusySlotId,
    chaseBusyDropboxId,
    controlBusyDropboxId,
    replacementModalTarget,
    replacementNoteInput,
    setReplacementNoteInput,
    isCreating,
    lastCreatedDropbox,
    setLastCreatedDropbox,
    upgradeNotice,
    unlockPassword,
    setUnlockPassword,
    isUnlocking,
    errorMessage,
    setErrorMessage,
    quorumItems,
    effectiveDecryptedMatters,
    decryption,
    applyDropboxTemplate,
    handleScopeOrgChange,
    handleMatterChange,
    handleTtlSecondsChange,
    handleAddIntakeDraft,
    handleUpdateIntakeDraft,
    handleRemoveIntakeDraft,
    handleAddChecklistDraft,
    handleUpdateChecklistDraft,
    handleMoveChecklistDraft,
    handleRemoveChecklistDraft,
    handleCreateDropbox,
    handleTogglePortalListing,
    handleCloseDropbox,
    handleToggleDropboxStatus,
    handleCloneDropbox,
    handleUpdateChase,
    handleUnlockPrivateKey,
    handleLockKeys,
    handleOpenQuorumTab,
    handleBurnSubmission,
    handleReviewChecklistSlot,
    openReplacementModal,
    closeReplacementModal,
  };
}
