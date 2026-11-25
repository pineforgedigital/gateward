"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { TransferDetailDrawer } from "@/components/dashboard/TransferDetailDrawer";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  EmptyState,
  Input,
  LockIcon,
  PlusIcon,
  SectionHeader,
  SendIcon,
  StatusBadge,
} from "@/components/ui";
import {
  decodeBase64Url,
  decryptTransferLabel,
  type TransferLabelPayload,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";
import {
  type DashboardTransferItem,
  formatRemainingTime,
  matchesStatusFilter,
} from "@/lib/transfers/status";

type DashboardTab = "all" | "active" | "expired" | "burned";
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
  { id: "all", label: "All Channels" },
  { id: "magic_link", label: "Magic Link" },
  { id: "split_key_email", label: "Split-Key Email" },
  { id: "inbound_dropbox", label: "Dropbox" },
  { id: "contact_drop", label: "Contact Drop" },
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
      return "Split-Key Email";
    case "magic_link":
      return "Magic Link";
    case "inbound_dropbox":
      return "Dropbox";
    case "contact_drop":
      return "Contact Drop";
  }
}

interface TransfersDashboardProps {
  initialTransfers: DashboardTransferItem[];
  initialNowMs: number;
}

export function TransfersDashboard({
  initialTransfers,
  initialNowMs,
}: TransfersDashboardProps) {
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
  const [decryptedLabels, setDecryptedLabels] = useState<
    Record<string, TransferLabelPayload>
  >({});

  const [activeTab, setActiveTab] = useState<DashboardTab>("all");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [nowMs, setNowMs] = useState(initialNowMs);

  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(
    null,
  );
  const [confirmingBurnId, setConfirmingBurnId] = useState<string | null>(null);
  const [burningId, setBurningId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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

  const activeCount = transfers.filter(
    (t) => t.liveStatus === "active" || t.liveStatus === "viewed",
  ).length;
  const totalCount = transfers.length;
  const retiredCount = transfers.filter(
    (t) => t.liveStatus === "burned" || t.liveStatus === "expired",
  ).length;
  const activeStorageBytes = transfers
    .filter(
      (t) =>
        t.liveStatus !== "burned" &&
        t.liveStatus !== "expired" &&
        t.storagePurgedAt === null,
    )
    .reduce((sum, t) => sum + t.totalSizeBytes, 0);

  const hasEncryptedLabels = transfers.some(
    (t) => t.encryptedSenderLabel !== null && t.canEditLabel,
  );

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredTransfers = transfers.filter((item) => {
    if (!matchesStatusFilter(item.liveStatus, activeTab)) return false;
    if (channelFilter !== "all" && getChannelKind(item) !== channelFilter) {
      return false;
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
      ? (transfers.find((t) => t.id === selectedTransferId) ?? null)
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
      setConfirmingBurnId(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to revoke transfer.",
      );
    } finally {
      setBurningId(null);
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
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Sender Control Plane"
        title="Active & Recent Transfers"
        description="Search private KEK-encrypted labels, inspect audit timelines, download Ed25519 receipts, and trigger instant kill-switch purges."
        actions={
          <Link
            href="/app/send"
            className={buttonStyles({ variant: "primary", size: "md" })}
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span>New Encrypted Transfer</span>
          </Link>
        }
      />

      {/* KPI Strip */}
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card padding="sm">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Active Transfers
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-accent">
            {activeCount}
          </dd>
        </Card>
        <Card padding="sm">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Total Recorded
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-fg">
            {totalCount}
          </dd>
        </Card>
        <Card padding="sm">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Burned / Expired
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-fg-secondary">
            {retiredCount}
          </dd>
        </Card>
        <Card padding="sm">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Active Encrypted Storage
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-fg">
            {formatBytes(activeStorageBytes)}
          </dd>
        </Card>
      </dl>

      {!isUnlocked && hasEncryptedLabels && (
        <AlertBanner
          variant="info"
          title="Private transfer labels are KEK-encrypted"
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
          Unlock Vault in RAM to decrypt transfer titles, notes, and enable
          client-side search.
        </AlertBanner>
      )}

      <Card padding="none">
        {/* Filter & Search Toolbar */}
        <div className="space-y-3 border-b border-border px-5 py-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Transfer status filter"
              className="inline-flex flex-wrap gap-1.5"
            >
              {FILTER_TABS.map((tab) => {
                const count = transfers.filter((item) =>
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
                    className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? "border-accent/50 bg-accent/10 text-accent"
                        : "border-border bg-surface-subtle text-fg-secondary hover:border-border-strong hover:text-fg"
                    }`}
                  >
                    {tab.label}{" "}
                    <span className="ml-1 font-mono text-[11px] opacity-80">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3">
              <div className="w-64">
                <Input
                  type="search"
                  aria-label="Search transfers by private label, tag, or UUID"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isUnlocked
                      ? "Search label, tag, note, or UUID..."
                      : "Search by UUID (unlock for labels)..."
                  }
                  className="py-1.5 text-xs"
                />
              </div>
              <span className="font-mono text-xs text-muted">
                {filteredTransfers.length} shown
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {CHANNEL_FILTERS.map((ch) => {
              const selected = channelFilter === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setChannelFilter(ch.id)}
                  className={`cursor-pointer rounded border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                    selected
                      ? "border-accent/40 bg-accent/10 text-accent"
                      : "border-border bg-surface-subtle text-muted hover:text-fg"
                  }`}
                >
                  {ch.label}
                </button>
              );
            })}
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
              title="No transfers match this filter"
              description="Create an encrypted secret or file transfer to track live status and manage burn switches here."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {(activeTab !== "all" ||
                    channelFilter !== "all" ||
                    searchQuery.trim() !== "") && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setActiveTab("all");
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
                </div>
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-border">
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
                  key={item.id}
                  onClick={() => setSelectedTransferId(item.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedTransferId(item.id);
                    }
                  }}
                  className="flex cursor-pointer flex-col gap-4 px-5 py-4 transition-colors hover:bg-elevated/40 sm:px-6 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={item.liveStatus} />
                      <Badge variant="neutral" size="sm">
                        {getChannelLabel(item)}
                      </Badge>
                      {item.emailSentAt ? (
                        <Badge variant="accent" size="sm">
                          Email Sent
                        </Badge>
                      ) : item.deliveryMode === "split_key_email" ? (
                        <Badge variant="warning" size="sm">
                          Email Pending
                        </Badge>
                      ) : null}
                      {item.burnAfterView && (
                        <Badge variant="warning" size="sm">
                          Burn After View
                        </Badge>
                      )}
                      {dec ? (
                        <span className="text-sm font-medium text-fg">
                          {dec.label}
                        </span>
                      ) : (
                        <span className="font-mono text-xs break-all text-fg">
                          {item.id}
                        </span>
                      )}
                      {!isUnlocked && item.encryptedSenderLabel && (
                        <Badge variant="neutral" size="sm">
                          <LockIcon className="h-3 w-3" />
                          <span>Locked Label</span>
                        </Badge>
                      )}
                    </div>

                    {dec && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-muted">
                          {item.id}
                        </span>
                        {dec.tags?.map((tag) => (
                          <Badge key={tag} variant="neutral" size="sm">
                            #{tag}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted">
                      <span>
                        {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                        {item.chunkCount === 1 ? "chunk" : "chunks"}
                      </span>
                      <span>Reveals: {item.downloadCount}</span>
                      <span>
                        {item.liveStatus === "burned" ||
                        item.liveStatus === "expired"
                          ? item.storagePurgedAt
                            ? "Storage purged"
                            : "Purge queued"
                          : formatRemainingTime(item.expiresAt, nowMs)}
                      </span>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedTransferId(item.id)}
                    >
                      Inspect
                    </Button>
                    {canRevoke &&
                      (isConfirming ? (
                        <div className="flex items-center gap-2">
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
                            variant="outline"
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
                          Revoke / Burn Now
                        </Button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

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
      />
    </div>
  );
}
