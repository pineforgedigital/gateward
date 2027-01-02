"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { BetaFeedbackCard } from "@/components/dashboard/BetaFeedbackCard";
import {
  OnboardingChecklist,
  type OnboardingChecklistStatus,
} from "@/components/dashboard/OnboardingChecklist";
import { TransferDetailDrawer } from "@/components/dashboard/TransferDetailDrawer";
import {
  AlertBanner,
  ArrowRightIcon,
  Badge,
  Button,
  buttonStyles,
  Card,
  Checkbox,
  EmptyState,
  FolderLockIcon,
  HelpTip,
  InboxIcon,
  Input,
  LockIcon,
  MessageSquareLockIcon,
  Modal,
  PageGuide,
  PlusIcon,
  SectionHeader,
  Select,
  SendIcon,
  StatusBadge,
  useToast,
} from "@/components/ui";
import {
  decodeBase64Url,
  decryptTransferLabel,
  type TransferLabelPayload,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";
import type { UnclaimedAssignedAccessCode } from "@/lib/operator/access-codes";
import {
  computeLiveTransferStatus,
  type DashboardTransferItem,
  formatRemainingTime,
  matchesStatusFilter,
} from "@/lib/transfers/status";

type DashboardTab = "all" | "active" | "expired" | "burned";
type QuickFilter = "all" | "unviewed" | "expiring_24h" | "awaiting_attestation";
type ScopeFilter = "all" | "personal" | "org";
type ChannelFilter =
  | "all"
  | "magic_link"
  | "split_key_email"
  | "inbound_dropbox"
  | "contact_drop";

const FILTER_TABS: readonly { id: DashboardTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "expired", label: "Expired" },
  { id: "burned", label: "Burned" },
];

const CHANNEL_FILTERS: readonly { id: ChannelFilter; label: string }[] = [
  { id: "all", label: "All channels" },
  { id: "magic_link", label: "Private link" },
  { id: "split_key_email", label: "Email verification" },
  { id: "inbound_dropbox", label: "File Request" },
  { id: "contact_drop", label: "Contact drop" },
];

function getChannelKind(
  item: DashboardTransferItem,
): Exclude<ChannelFilter, "all"> {
  if (item.direction === "outbound_link") {
    return item.deliveryMode === "split_key_email"
      ? "split_key_email"
      : "magic_link";
  }
  if (item.direction === "inbound_dropbox") {
    return "inbound_dropbox";
  }
  return "contact_drop";
}

function getChannelLabel(item: DashboardTransferItem): string {
  switch (getChannelKind(item)) {
    case "split_key_email":
      return "Email verification";
    case "magic_link":
      return "Private link";
    case "inbound_dropbox":
      return "File Request";
    case "contact_drop":
      return "Contact drop";
  }
}

interface WorkspaceAreaCounts {
  dropboxes: number;
  rooms: number;
  folders: number;
}

interface TransfersDashboardProps {
  initialTransfers: DashboardTransferItem[];
  initialNowMs: number;
  totalWorkspaceItems?: number;
  workspaceCounts?: WorkspaceAreaCounts;
  pendingOrgInviteCount?: number;
  userEmail?: string;
  betaFeedbackEnabled?: boolean;
  unclaimedTrialCode?: UnclaimedAssignedAccessCode | null;
  onboardingStatus?: OnboardingChecklistStatus;
}

export function TransfersDashboard({
  initialTransfers,
  initialNowMs,
  totalWorkspaceItems = initialTransfers.length,
  workspaceCounts = { dropboxes: 0, rooms: 0, folders: 0 },
  pendingOrgInviteCount = 0,
  userEmail = "",
  betaFeedbackEnabled = true,
  unclaimedTrialCode = null,
  onboardingStatus,
}: TransfersDashboardProps) {
  const router = useRouter();
  const toast = useToast();
  const {
    userId,
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    getKek,
    openUnlockModal,
  } = useVaultKey();

  const [transfers, setTransfers] =
    useState<DashboardTransferItem[]>(initialTransfers);
  const [trialCode, setTrialCode] =
    useState<UnclaimedAssignedAccessCode | null>(unclaimedTrialCode);
  const [trialDismissed, setTrialDismissed] = useState(false);
  const [trialRedeeming, setTrialRedeeming] = useState(false);

  useEffect(() => {
    if (!trialCode) return;
    const timer = window.setTimeout(() => {
      try {
        if (
          window.localStorage.getItem(
            `gw_dismissed_trial_notice:${trialCode.id}`,
          ) === "1"
        ) {
          setTrialDismissed(true);
        }
      } catch {
        // Ignore restricted storage access
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [trialCode]);

  function handleDismissTrialNotice() {
    if (trialCode) {
      try {
        window.localStorage.setItem(
          `gw_dismissed_trial_notice:${trialCode.id}`,
          "1",
        );
      } catch {
        // Ignore restricted storage access
      }
    }
    setTrialDismissed(true);
  }

  async function handleRedeemTrialCode() {
    if (!trialCode || trialRedeeming) return;
    setTrialRedeeming(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/billing/redeem-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trialCode.code }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        redemption?: {
          code: string;
          granted_tier: "pro" | "team";
          expires_at: string;
        };
      } | null;
      if (!res.ok || !payload?.ok || !payload.redemption) {
        throw new Error(payload?.error ?? "Unable to redeem trial code.");
      }
      const tierLabel =
        payload.redemption.granted_tier === "team" ? "Team" : "Pro";
      setTrialCode(null);
      toast.success(
        `${tierLabel} trial activated`,
        `Code ${payload.redemption.code} unlocked ${tierLabel} features on your account.`,
      );
      router.refresh();
    } catch (error) {
      toast.error(
        "Redeem failed",
        error instanceof Error
          ? error.message
          : "Unable to redeem trial code.",
      );
    } finally {
      setTrialRedeeming(false);
    }
  }
  const [decryptedLabels, setDecryptedLabels] = useState<
    Record<string, TransferLabelPayload>
  >({});

  const [activeTab, setActiveTab] = useState<DashboardTab>("all");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [nowMs, setNowMs] = useState(initialNowMs);

  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(
    null,
  );
  const [selectedBulkIds, setSelectedBulkIds] = useState<string[]>([]);
  const [bulkBurnModalOpen, setBulkBurnModalOpen] = useState(false);
  const [bulkBurning, setBulkBurning] = useState(false);
  const [confirmingBurnId, setConfirmingBurnId] = useState<string | null>(null);
  const [burningId, setBurningId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [tourCompleted, setTourCompleted] = useState<boolean>(
    onboardingStatus ? Boolean(onboardingStatus.tourCompleted) : true,
  );

  function handleReplayTour() {
    setTourCompleted(false);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("gw:replay-tour"));
    }
  }

  useEffect(() => {
    function onTourCompleted() {
      setTourCompleted(true);
    }
    window.addEventListener("gw:tour-completed", onTourCompleted);

    let replayTimer: number | null = null;
    const url = new URL(window.location.href);
    if (url.searchParams.get("tour") === "1") {
      replayTimer = window.setTimeout(() => {
        setTourCompleted(false);
        window.dispatchEvent(new CustomEvent("gw:replay-tour"));
        router.replace("/app", { scroll: false });
      }, 0);
    }

    return () => {
      window.removeEventListener("gw:tour-completed", onTourCompleted);
      if (replayTimer !== null) {
        window.clearTimeout(replayTimer);
      }
    };
  }, [router]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const kek = getKek();
    if (!isUnlocked || !kek || !userId) {
      return;
    }

    let cancelled = false;
    async function decryptAll() {
      const next: Record<string, TransferLabelPayload> = {};
      for (const item of transfers) {
        if (!item.encryptedSenderLabel || !kek || !userId) continue;
        try {
          const decrypted = await decryptTransferLabel(
            decodeBase64Url(item.encryptedSenderLabel),
            kek,
            item.id,
            userId,
          );
          next[item.id] = decrypted;
        } catch {
          // Ignore malformed/non-matching label blobs gracefully.
        }
      }
      if (!cancelled) {
        setDecryptedLabels(next);
      }
    }

    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, getKek, userId, transfers]);

  const visibleLabels = isUnlocked ? decryptedLabels : {};
  const canUnlockVault = canUnlockWithPassword || canUnlockWithPasskeyPrf;

  const transfersWithLiveStatus: DashboardTransferItem[] = transfers.map(
    (item) => ({
      ...item,
      liveStatus: computeLiveTransferStatus(
        {
          status: item.status,
          downloadCount: item.downloadCount,
          expiresAt: new Date(item.expiresAt),
        },
        new Date(nowMs),
      ),
    }),
  );

  const activeCount = transfersWithLiveStatus.filter(
    (t) => t.liveStatus === "active" || t.liveStatus === "viewed",
  ).length;
  const totalCount = transfersWithLiveStatus.length;
  const burnedCount = transfersWithLiveStatus.filter(
    (t) => t.liveStatus === "burned",
  ).length;
  const activeStorageBytes = transfersWithLiveStatus
    .filter(
      (t) =>
        t.liveStatus !== "burned" &&
        t.liveStatus !== "expired" &&
        t.storagePurgedAt === null,
    )
    .reduce((sum, t) => sum + t.totalSizeBytes, 0);

  const hasEncryptedLabels = transfersWithLiveStatus.some(
    (t) => t.encryptedSenderLabel !== null && t.canEditLabel,
  );

  const hasOrgTransfers = transfersWithLiveStatus.some((t) =>
    Boolean(t.organizationId),
  );
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredTransfers = transfersWithLiveStatus.filter((item) => {
    if (!matchesStatusFilter(item.liveStatus, activeTab)) return false;
    if (channelFilter !== "all" && getChannelKind(item) !== channelFilter) {
      return false;
    }
    if (scopeFilter === "personal" && item.organizationId) return false;
    if (scopeFilter === "org" && !item.organizationId) return false;
    if (quickFilter === "unviewed") {
      if (item.liveStatus !== "active" || item.downloadCount > 0) return false;
    } else if (quickFilter === "expiring_24h") {
      const remMs = new Date(item.expiresAt).getTime() - nowMs;
      if (
        (item.liveStatus !== "active" && item.liveStatus !== "viewed") ||
        remMs <= 0 ||
        remMs > 86_400_000
      ) {
        return false;
      }
    } else if (quickFilter === "awaiting_attestation") {
      const reqCount = item.requiredAttestationCount ?? 1;
      const doneCount = item.attestationCount ?? 0;
      if (
        !item.requireAttestation ||
        doneCount >= reqCount ||
        item.liveStatus === "burned" ||
        item.liveStatus === "expired"
      ) {
        return false;
      }
    }
    if (!normalizedSearch) return true;

    if (item.id.toLowerCase().includes(normalizedSearch)) return true;
    const dec = visibleLabels[item.id];
    if (!dec) return false;
    if (dec.label.toLowerCase().includes(normalizedSearch)) return true;
    if (dec.note?.toLowerCase().includes(normalizedSearch)) return true;
    if (dec.tags?.some((tag) => tag.toLowerCase().includes(normalizedSearch))) {
      return true;
    }
    return false;
  });

  const selectedTransfer =
    selectedTransferId !== null
      ? (transfersWithLiveStatus.find((t) => t.id === selectedTransferId) ?? null)
      : null;

  async function handleConfirmBurn(transferId: string) {
    setBurningId(transferId);
    setErrorMessage(null);

    try {
      const res = await fetch(`/api/transfers/${transferId}/burn`, {
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        storage_purged_at?: string;
      } | null;

      if (!res.ok) {
        throw new Error(payload?.error ?? "Failed to revoke transfer.");
      }

      setTransfers((prev) =>
        prev.map((item) =>
          item.id === transferId
            ? {
              ...item,
              status: "burned",
              liveStatus: "burned",
              storagePurgedAt:
                payload?.storage_purged_at ?? new Date().toISOString(),
            }
            : item,
        ),
      );
      setSelectedBulkIds((prev) => prev.filter((id) => id !== transferId));
      setConfirmingBurnId(null);
      toast.success("Transfer deleted", "Link disabled and encrypted files purged.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to revoke transfer.",
      );
    } finally {
      setBurningId(null);
    }
  }

  function handleTransferUpdated(
    transferId: string,
    patch: Partial<DashboardTransferItem>,
  ) {
    setTransfers((prev) =>
      prev.map((item) => (item.id === transferId ? { ...item, ...patch } : item)),
    );
  }

  async function handleConfirmBulkBurn() {
    if (selectedBulkIds.length === 0 || bulkBurning) return;
    setBulkBurning(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/transfers/bulk-burn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transfer_ids: selectedBulkIds.slice(0, 25) }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        burned_ids?: string[];
      } | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Bulk revoke failed.");
      }
      const burnedSet = new Set(payload.burned_ids ?? []);
      const purgedAt = new Date().toISOString();
      setTransfers((prev) =>
        prev.map((item) =>
          burnedSet.has(item.id)
            ? {
              ...item,
              status: "burned",
              liveStatus: "burned",
              storagePurgedAt: item.storagePurgedAt ?? purgedAt,
            }
            : item,
        ),
      );
      setSelectedBulkIds((prev) => prev.filter((id) => !burnedSet.has(id)));
      setBulkBurnModalOpen(false);
      toast.success(
        "Transfers deleted",
        `${burnedSet.size} transfer${burnedSet.size === 1 ? "" : "s"} permanently deleted.`,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Bulk revoke failed.",
      );
    } finally {
      setBulkBurning(false);
    }
  }

  function handleLabelUpdated(
    transferId: string,
    encryptedSenderLabel: string | null,
    decrypted: TransferLabelPayload | null,
  ) {
    setTransfers((prev) =>
      prev.map((item) =>
        item.id === transferId ? { ...item, encryptedSenderLabel } : item,
      ),
    );
    setDecryptedLabels((prev) => {
      const copy = { ...prev };
      if (decrypted) {
        copy[transferId] = decrypted;
      } else {
        delete copy[transferId];
      }
      return copy;
    });
    toast.success("Label updated", "Private label saved locally and encrypted.");
  }

  const showFirstRunPicker =
    totalWorkspaceItems === 0 && transfers.length === 0;
  const trialExpiryLabel = trialCode?.expires_at
    ? new Date(trialCode.expires_at).toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Workspace overview"
        title="Active & recent transfers"
        description="Track client transfers, decrypt private labels in your browser, download signed receipts, or delete links immediately."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {tourCompleted && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleReplayTour}
              >
                Workspace tour
              </Button>
            )}
            <Link
              href="/app/dropboxes"
              className={`hidden md:inline-flex ${buttonStyles({
                variant: "secondary",
                size: "sm",
              })}`}
            >
              <InboxIcon className="h-3.5 w-3.5 text-muted" />
              <span>Request Files</span>
            </Link>
            <Link
              href="/app/rooms"
              className={`hidden md:inline-flex ${buttonStyles({
                variant: "secondary",
                size: "sm",
              })}`}
            >
              <MessageSquareLockIcon className="h-3.5 w-3.5 text-slate-accent" />
              <span>Open Room</span>
            </Link>
            <Link
              href="/app/send"
              className={`md:hidden ${buttonStyles({
                variant: "primary",
                size: "md",
              })}`}
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span>New Transfer</span>
            </Link>
          </div>
        }
      />

      {trialCode && !trialDismissed && (
        <div
          role="region"
          aria-label="Free trial code available"
          className="flex flex-col gap-3 rounded-xl border border-accent/25 bg-accent-soft/40 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent" size="sm">
                Free trial
              </Badge>
              <p className="text-sm font-semibold text-fg">
                Your free {trialCode.duration_days}-day{" "}
                {trialCode.plan_tier === "team" ? "Team" : "Pro"} trial code is
                ready
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
              <code className="rounded border border-accent/25 bg-surface px-2 py-0.5 font-mono font-semibold text-fg">
                {trialCode.code}
              </code>
              <span>
                Locked to your account
                {trialExpiryLabel ? ` · Claim by ${trialExpiryLabel} (UTC)` : ""}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={trialRedeeming}
              onClick={() => void handleRedeemTrialCode()}
            >
              Redeem now
            </Button>
            <Link
              href={`/app/billing?code=${encodeURIComponent(trialCode.code)}`}
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              Open Billing
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={trialRedeeming}
              onClick={handleDismissTrialNotice}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

      <PageGuide
        storageKey="overview"
        title="Which tool should I use?"
        defaultOpen={totalCount === 0}
        summary="Gateward has four tools depending on which way files are moving and who can see them."
        steps={[
          {
            title: "Send (one-way out)",
            detail: "Share files or a password with an auto-delete timer.",
          },
          {
            title: "File Requests (one-way in)",
            detail: "Give clients a no-login upload link with an optional checklist.",
          },
          {
            title: "Client Rooms (two-way)",
            detail: "Temporary shared space to trade messages and files back and forth.",
          },
          {
            title: "Client Folders (internal only)",
            detail: "Private organizer only your team sees. Group items and delete together.",
          },
        ]}
        compareNote="Need to invite staff or add firm branding?"
        compareLinks={[
          { label: "Go to Team", href: "/app/team" },
          { label: "Account Settings", href: "/app/settings" },
        ]}
      />

      {pendingOrgInviteCount > 0 && (
        <AlertBanner
          variant="neutral"
          title={`You have ${pendingOrgInviteCount} pending team ${
            pendingOrgInviteCount === 1 ? "invitation" : "invitations"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Accept your invitation so external Team File Requests can lock new
              submissions to your encryption key.
            </span>
            <Link
              href="/app/team"
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              Review &amp; join team
            </Link>
          </div>
        </AlertBanner>
      )}

      {showFirstRunPicker && (
        <section aria-labelledby="first-run-heading" className="space-y-4">
          <h2
            id="first-run-heading"
            className="font-display text-lg font-semibold text-fg"
          >
            What do you want to do first?
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <Link
              href="/app/send"
              className="gw-card-lift group flex flex-col justify-between rounded-xl border border-border bg-surface p-6 gw-shadow-card"
            >
              <div>
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <SendIcon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-base font-semibold text-fg">
                  Send a private link
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                  Encrypt files or a secret message in your browser and share an
                  auto-expiring link.
                </p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-accent transition-transform group-hover:translate-x-0.5">
                <span>Start sending</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </span>
            </Link>

            <Link
              href="/app/dropboxes"
              className="gw-card-lift group flex flex-col justify-between rounded-xl border border-border bg-surface p-6 gw-shadow-card"
            >
              <div>
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <InboxIcon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-base font-semibold text-fg">
                  Request files from a client
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                  Create a no-login upload link with optional document
                  checklists so clients can send files safely.
                </p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-accent transition-transform group-hover:translate-x-0.5">
                <span>Create File Request</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </span>
            </Link>

            <Link
              href="/app/rooms"
              className="gw-card-lift group flex flex-col justify-between rounded-xl border border-border bg-surface p-6 gw-shadow-card"
            >
              <div>
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <MessageSquareLockIcon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-base font-semibold text-fg">
                  Open a Client Room
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                  Start a temporary two-way encrypted room to exchange files and
                  notes back and forth.
                </p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-accent transition-transform group-hover:translate-x-0.5">
                <span>Open Client Room</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </span>
            </Link>
          </div>
        </section>
      )}

      {onboardingStatus && (
        <OnboardingChecklist
          initialStatus={{ ...onboardingStatus, tourCompleted }}
          onReplayTour={handleReplayTour}
        />
      )}

      {/* Unified 4-column hairline-divided KPI stat strip */}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border gw-shadow-card lg:grid-cols-4">
            <button
              type="button"
              onClick={() =>
                setActiveTab(activeTab === "active" ? "all" : "active")
              }
              className={`group flex cursor-pointer flex-col justify-between bg-surface p-4 text-left transition-colors hover:bg-canvas/70 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:p-5 ${
                activeTab === "active" ? "bg-accent-soft/45" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">
                  Active transfers
                </span>
                <SendIcon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    activeTab === "active" ? "text-accent" : "text-muted/80"
                  }`}
                />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tracking-tight tabular-nums text-fg">
                {activeCount}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-muted">
                <span>{formatBytes(activeStorageBytes)} active</span>
                <span aria-hidden="true">·</span>
                <span>{totalCount} total</span>
                {burnedCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{burnedCount} burned</span>
                  </>
                )}
              </p>
            </button>

            <Link
              href="/app/dropboxes"
              className="group flex flex-col justify-between bg-surface p-4 text-left transition-colors hover:bg-canvas/70 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">
                  File Requests
                </span>
                <InboxIcon className="h-3.5 w-3.5 shrink-0 text-muted/80 transition-colors group-hover:text-accent" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tracking-tight tabular-nums text-fg">
                {workspaceCounts.dropboxes}
              </p>
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-fg-secondary transition-colors group-hover:text-accent">
                <span>Open upload links</span>
                <ArrowRightIcon className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
              </p>
            </Link>

            <Link
              href="/app/rooms"
              className="group flex flex-col justify-between bg-surface p-4 text-left transition-colors hover:bg-canvas/70 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">
                  Client Rooms
                </span>
                <MessageSquareLockIcon className="h-3.5 w-3.5 shrink-0 text-muted/80 transition-colors group-hover:text-accent" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tracking-tight tabular-nums text-fg">
                {workspaceCounts.rooms}
              </p>
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-fg-secondary transition-colors group-hover:text-accent">
                <span>Two-way rooms</span>
                <ArrowRightIcon className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
              </p>
            </Link>

            <Link
              href="/app/matters"
              className="group flex flex-col justify-between bg-surface p-4 text-left transition-colors hover:bg-canvas/70 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">
                  Client Folders
                </span>
                <FolderLockIcon className="h-3.5 w-3.5 shrink-0 text-muted/80 transition-colors group-hover:text-accent" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tracking-tight tabular-nums text-fg">
                {workspaceCounts.folders}
              </p>
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-fg-secondary transition-colors group-hover:text-accent">
                <span>Encrypted workspaces</span>
                <ArrowRightIcon className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
              </p>
            </Link>
          </div>

          {!isUnlocked && hasEncryptedLabels && (
            <AlertBanner
              variant="neutral"
              title="Private transfer labels are encrypted"
              action={
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!canUnlockVault}
                  onClick={openUnlockModal}
                >
                  Unlock Vault
                </Button>
              }
            >
              Unlock your vault key in this browser to reveal private transfer
              titles, notes, and search across your transfers.
            </AlertBanner>
          )}

          <Card padding="none" className="overflow-hidden">
            {/* Filter & Search Toolbar */}
            <div className="flex flex-col gap-3 border-b border-border px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
              <div
                role="tablist"
                aria-label="Transfer status filter"
                className="inline-flex w-fit flex-wrap items-center gap-0.5 rounded-lg border border-border bg-canvas p-0.5"
              >
                {FILTER_TABS.map((tab) => {
                  const count = transfersWithLiveStatus.filter((item) =>
                    matchesStatusFilter(item.liveStatus, tab.id),
                  ).length;
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected
                          ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                          : "text-muted hover:text-fg"
                        }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`tabular-nums ${
                          selected ? "text-accent" : "text-muted"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hasOrgTransfers && (
                  <Select
                    aria-label="Filter by workspace scope"
                    value={scopeFilter}
                    onChange={(e) => setScopeFilter(e.target.value as ScopeFilter)}
                    className="w-auto py-1.5 text-xs"
                  >
                    <option value="all">All scopes</option>
                    <option value="personal">Personal</option>
                    <option value="org">Team orgs</option>
                  </Select>
                )}

                <Select
                  aria-label="Filter by delivery channel"
                  value={channelFilter}
                  onChange={(e) =>
                    setChannelFilter(e.target.value as ChannelFilter)
                  }
                  className="w-auto py-1.5 text-xs"
                >
                  {CHANNEL_FILTERS.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.label}
                    </option>
                  ))}
                </Select>

                <div className="w-full sm:w-60">
                  <Input
                    type="search"
                    aria-label="Search transfers by private label, tag, or UUID"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isUnlocked
                        ? "Search label, tag, or ID..."
                        : "Search by transfer ID..."
                    }
                    className="py-1.5 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Quick filters & contextual bulk-select action bar */}
            <div
              className={`flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2 sm:px-5 ${
                selectedBulkIds.length > 0
                  ? "border-accent/25 bg-accent-soft/55"
                  : "border-border bg-canvas/60"
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: "All views" },
                    { id: "unviewed", label: "Unviewed" },
                    { id: "expiring_24h", label: "Expiring < 24h" },
                    { id: "awaiting_attestation", label: "Awaiting attestation" },
                  ] as const
                ).map((chip) => {
                  const active = quickFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setQuickFilter(chip.id)}
                      className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active
                          ? "border-accent/40 bg-surface text-accent shadow-2xs"
                          : "border-transparent text-fg-secondary hover:border-border hover:bg-surface hover:text-fg"
                        }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
                <span className="ml-1 text-[11px] tabular-nums text-muted">
                  {filteredTransfers.length} shown
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const revocableVisible = filteredTransfers.filter(
                    (t) =>
                      t.liveStatus === "active" ||
                      t.liveStatus === "viewed" ||
                      t.liveStatus === "pending",
                  );
                  if (revocableVisible.length === 0) return null;
                  const visibleIds = revocableVisible.slice(0, 25).map((t) => t.id);
                  const allSelected =
                    visibleIds.length > 0 &&
                    visibleIds.every((id) => selectedBulkIds.includes(id));

                  return (
                    <>
                      {selectedBulkIds.length > 0 && (
                        <span className="text-[11px] font-medium tabular-nums text-accent">
                          {selectedBulkIds.length} selected
                        </span>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setSelectedBulkIds(allSelected ? [] : visibleIds)
                        }
                      >
                        {allSelected ? "Clear selection" : `Select active (${visibleIds.length})`}
                      </Button>
                      {selectedBulkIds.length > 0 && (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => setBulkBurnModalOpen(true)}
                        >
                          Burn {selectedBulkIds.length} selected
                        </Button>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            {errorMessage && (
              <div className="px-6 pt-4">
                <AlertBanner variant="danger">{errorMessage}</AlertBanner>
              </div>
            )}

            {filteredTransfers.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<SendIcon className="h-5 w-5" />}
                  title={
                    transfers.length === 0
                      ? "No encrypted transfers yet"
                      : "No transfers match this filter"
                  }
                  description={
                    transfers.length === 0
                      ? "Send an encrypted file or secret in seconds, or create a File Request from a starter template."
                      : "Try adjusting your status, channel, or search filters, or create a new encrypted transfer."
                  }
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {(activeTab !== "all" ||
                        quickFilter !== "all" ||
                        scopeFilter !== "all" ||
                        channelFilter !== "all" ||
                        searchQuery.trim() !== "") && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setActiveTab("all");
                              setQuickFilter("all");
                              setScopeFilter("all");
                              setChannelFilter("all");
                              setSearchQuery("");
                            }}
                          >
                            Reset Filters
                          </Button>
                        )}
                      <Link
                        href="/app/send"
                        className={buttonStyles({ variant: "primary", size: "sm" })}
                      >
                        Send Encrypted Transfer
                      </Link>
                      {transfers.length === 0 && (
                        <Link
                          href="/app/dropboxes?tab=templates"
                          className={buttonStyles({
                            variant: "secondary",
                            size: "sm",
                          })}
                        >
                          Browse Starter Packs
                        </Link>
                      )}
                    </div>
                  }
                />
              </div>
            ) : (
              <>
                {/* Desktop Hairline-Divided Table */}
                <div className="hidden overflow-x-auto lg:block">
                  <table className="min-w-full divide-y divide-border text-left text-xs">
                    <thead className="bg-surface-subtle/70 text-[11px] font-medium text-muted">
                      <tr>
                        <th scope="col" className="w-10 py-2.5 pl-5 pr-2">
                          <span className="sr-only">Select</span>
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Transfer
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Channel
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Status
                        </th>
                        <th scope="col" className="px-3 py-2.5 text-right">
                          Size
                        </th>
                        <th scope="col" className="px-3 py-2.5 text-right">
                          Opens
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Lifecycle
                        </th>
                        <th scope="col" className="py-2.5 pl-3 pr-5 text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-surface">
                      {filteredTransfers.map((item) => {
                        const canRevoke =
                          item.liveStatus === "active" ||
                          item.liveStatus === "viewed" ||
                          item.liveStatus === "pending";
                        const isConfirming = confirmingBurnId === item.id;
                        const isBurning = burningId === item.id;
                        const dec = visibleLabels[item.id];
                        const isSelected = selectedBulkIds.includes(item.id);

                        return (
                          <tr
                            key={`row-${item.id}`}
                            onClick={() => setSelectedTransferId(item.id)}
                            className={`cursor-pointer transition-colors hover:bg-canvas/70 ${
                              isSelected ? "bg-accent-soft/30" : ""
                            }`}
                          >
                            <td
                              className="py-3 pl-5 pr-2 align-middle"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {canRevoke ? (
                                <Checkbox
                                  label={
                                    <span className="sr-only">
                                      {`Select transfer ${item.id} for bulk burn`}
                                    </span>
                                  }
                                  aria-label={`Select transfer ${item.id} for bulk burn`}
                                  checked={isSelected}
                                  disabled={
                                    !isSelected && selectedBulkIds.length >= 25
                                  }
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setSelectedBulkIds((prev) =>
                                      checked
                                        ? prev.includes(item.id)
                                          ? prev
                                          : [...prev, item.id].slice(0, 25)
                                        : prev.filter((id) => id !== item.id),
                                    );
                                  }}
                                />
                              ) : null}
                            </td>
                            <td className="max-w-xs px-3 py-3 align-middle">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {dec ? (
                                    <span className="truncate font-medium text-fg">
                                      {dec.label}
                                    </span>
                                  ) : (
                                    <span className="truncate font-mono text-xs font-medium text-fg">
                                      {item.id}
                                    </span>
                                  )}
                                  {!isUnlocked && item.encryptedSenderLabel && (
                                    <Badge variant="neutral" size="sm">
                                      <LockIcon className="h-3 w-3" />
                                      <span>Locked</span>
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {dec && (
                                    <span className="font-mono text-[11px] text-muted">
                                      {item.id.slice(0, 8)}
                                    </span>
                                  )}
                                  {item.burnAfterView && (
                                    <Badge variant="warning" size="sm">
                                      Delete after view
                                    </Badge>
                                  )}
                                  {item.deliveryMode === "split_key_email" &&
                                    !item.emailSentAt && (
                                      <Badge variant="warning" size="sm">
                                        Email queued
                                      </Badge>
                                    )}
                                </div>
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 align-middle text-fg-secondary">
                              {getChannelLabel(item)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 align-middle">
                              <StatusBadge status={item.liveStatus} size="sm" />
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right align-middle tabular-nums text-fg-secondary">
                              {formatBytes(item.totalSizeBytes)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right align-middle tabular-nums text-fg-secondary">
                              {item.maxDownloads !== null
                                ? `${item.downloadCount}/${item.maxDownloads}`
                                : item.downloadCount}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 align-middle tabular-nums text-muted">
                              {item.liveStatus === "burned" ||
                              item.liveStatus === "expired"
                                ? item.storagePurgedAt
                                  ? "Storage purged"
                                  : "Purge queued"
                                : formatRemainingTime(item.expiresAt, nowMs)}
                            </td>
                            <td
                              className="whitespace-nowrap py-3 pl-3 pr-5 text-right align-middle"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => setSelectedTransferId(item.id)}
                                >
                                  Inspect
                                </Button>
                                {canRevoke &&
                                  (isConfirming ? (
                                    <>
                                      <Button
                                        type="button"
                                        variant="danger"
                                        size="sm"
                                        loading={isBurning}
                                        loadingLabel="Purging..."
                                        onClick={() =>
                                          void handleConfirmBurn(item.id)
                                        }
                                      >
                                        Confirm Burn
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        disabled={isBurning}
                                        onClick={() => setConfirmingBurnId(null)}
                                      >
                                        Cancel
                                      </Button>
                                    </>
                                  ) : (
                                    <>
                                      <Button
                                        type="button"
                                        variant="danger"
                                        size="sm"
                                        onClick={() => {
                                          setConfirmingBurnId(item.id);
                                          setErrorMessage(null);
                                        }}
                                      >
                                        Revoke
                                      </Button>
                                      <HelpTip
                                        align="end"
                                        label="About Revoke"
                                        text="Immediately disables this link and permanently deletes its encrypted files from storage."
                                      />
                                    </>
                                  ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Stacked Mobile Cards (zero horizontal overflow at 390px) */}
                <div className="divide-y divide-border lg:hidden">
                  {filteredTransfers.map((item) => {
                    const canRevoke =
                      item.liveStatus === "active" ||
                      item.liveStatus === "viewed" ||
                      item.liveStatus === "pending";
                    const isConfirming = confirmingBurnId === item.id;
                    const isBurning = burningId === item.id;
                    const dec = visibleLabels[item.id];

                    return (
                      <div
                        key={`card-${item.id}`}
                        onClick={() => setSelectedTransferId(item.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (
                            (e.target as HTMLElement).closest(
                              "button, a, input, select, textarea, label",
                            )
                          ) {
                            return;
                          }
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedTransferId(item.id);
                          }
                        }}
                        className="flex cursor-pointer flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-canvas/70 sm:px-5"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          {canRevoke && (
                            <div
                              className="pt-0.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Checkbox
                                label={
                                  <span className="sr-only">
                                    {`Select transfer ${item.id} for bulk burn`}
                                  </span>
                                }
                                aria-label={`Select transfer ${item.id} for bulk burn`}
                                checked={selectedBulkIds.includes(item.id)}
                                disabled={
                                  !selectedBulkIds.includes(item.id) &&
                                  selectedBulkIds.length >= 25
                                }
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setSelectedBulkIds((prev) =>
                                    checked
                                      ? prev.includes(item.id)
                                        ? prev
                                        : [...prev, item.id].slice(0, 25)
                                      : prev.filter((id) => id !== item.id),
                                  );
                                }}
                              />
                            </div>
                          )}
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {dec ? (
                                <span className="font-display text-sm font-semibold text-fg">
                                  {dec.label}
                                </span>
                              ) : (
                                <span className="font-mono text-xs font-medium break-all text-fg">
                                  {item.id}
                                </span>
                              )}
                              <StatusBadge status={item.liveStatus} size="sm" />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.burnAfterView && (
                                <Badge variant="warning" size="sm">
                                  Delete after viewing
                                </Badge>
                              )}
                              {item.deliveryMode === "split_key_email" &&
                                !item.emailSentAt && (
                                  <Badge variant="warning" size="sm">
                                    Email queued
                                  </Badge>
                                )}
                              {!isUnlocked && item.encryptedSenderLabel && (
                                <Badge variant="neutral" size="sm">
                                  <LockIcon className="h-3 w-3" />
                                  <span>Locked label</span>
                                </Badge>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                              <span className="font-medium text-fg-secondary">
                                {getChannelLabel(item)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {formatBytes(item.totalSizeBytes)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {item.downloadCount}{" "}
                                {item.downloadCount === 1 ? "reveal" : "reveals"}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {item.liveStatus === "burned" ||
                                item.liveStatus === "expired"
                                  ? item.storagePurgedAt
                                    ? "Storage purged"
                                    : "Purge queued"
                                  : formatRemainingTime(item.expiresAt, nowMs)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div
                          className="flex flex-wrap items-center gap-2 pl-7"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setSelectedTransferId(item.id)}
                          >
                            Inspect
                          </Button>
                          {canRevoke &&
                            (isConfirming ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  variant="danger"
                                  size="sm"
                                  loading={isBurning}
                                  loadingLabel="Purging..."
                                  onClick={() => void handleConfirmBurn(item.id)}
                                >
                                  Confirm Burn
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={isBurning}
                                  onClick={() => setConfirmingBurnId(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                  setConfirmingBurnId(item.id);
                                  setErrorMessage(null);
                                }}
                              >
                                Revoke
                              </Button>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Card>

      {betaFeedbackEnabled && (
        <BetaFeedbackCard defaultEmail={userEmail} pagePath="/app" />
      )}

      <TransferDetailDrawer
        item={selectedTransfer}
        decryptedLabel={
          selectedTransfer ? (visibleLabels[selectedTransfer.id] ?? null) : null
        }
        nowMs={nowMs}
        isBurning={selectedTransfer !== null && burningId === selectedTransfer.id}
        onClose={() => setSelectedTransferId(null)}
        onBurnTransfer={handleConfirmBurn}
        onLabelUpdated={handleLabelUpdated}
        onTransferUpdated={handleTransferUpdated}
      />

      <Modal
        isOpen={bulkBurnModalOpen}
        onClose={() => {
          if (!bulkBurning) setBulkBurnModalOpen(false);
        }}
        eyebrow="Bulk Revocation"
        title={`Permanently burn ${selectedBulkIds.length} transfers?`}
        description="This immediately revokes every selected link, shreds any server key shares, and purges encrypted chunks from storage."
        preventClose={bulkBurning}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={bulkBurning}
            onClick={() => setBulkBurnModalOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            loading={bulkBurning}
            loadingLabel="Burning selected..."
            onClick={() => void handleConfirmBulkBurn()}
          >
            Confirm Burn All ({selectedBulkIds.length})
          </Button>
        </div>
      </Modal>
    </div>
  );
}