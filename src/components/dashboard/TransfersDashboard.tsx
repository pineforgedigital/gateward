"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { TransferDetailDrawer } from "@/components/dashboard/TransferDetailDrawer";
import {
  decodeBase64Url,
  decryptTransferLabel,
  type TransferLabelPayload,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";
import {
  type DashboardTransferItem,
  formatRemainingTime,
  type LiveTransferStatus,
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

function getChannelKind(item: DashboardTransferItem): Exclude<ChannelFilter, "all"> {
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

function StatusBadge({ liveStatus }: { liveStatus: LiveTransferStatus }) {
  switch (liveStatus) {
    case "active":
      return (
        <span className="inline-flex rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] font-medium text-accent uppercase">
          Active
        </span>
      );
    case "viewed":
      return (
        <span className="inline-flex rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] font-medium text-accent uppercase">
          Viewed
        </span>
      );
    case "pending":
      return (
        <span className="inline-flex rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] font-medium text-warning uppercase">
          Pending
        </span>
      );
    case "burned":
      return (
        <span className="inline-flex rounded border border-danger/40 bg-danger/10 px-2 py-0.5 font-mono text-[11px] font-medium text-danger uppercase">
          Burned
        </span>
      );
    case "expired":
      return (
        <span className="inline-flex rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[11px] font-medium text-muted uppercase">
          Expired
        </span>
      );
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
  const { userId, isUnlocked, canUnlockWithPassword, getKek, openUnlockModal } =
    useVaultKey();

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

  // Compute KPI metrics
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
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-6">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Sender Control Plane
          </p>
          <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
            Active &amp; Recent Transfers
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Search private KEK-encrypted labels, inspect audit timelines, and
            trigger instant kill-switch purges.
          </p>
        </div>

        <Link
          href="/app/send"
          className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
        >
          New Encrypted Transfer
        </Link>
      </div>

      {/* KPI Strip */}
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-surface p-4">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Active Transfers
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-accent">
            {activeCount}
          </dd>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Total Recorded
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-zinc-100">
            {totalCount}
          </dd>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Burned / Expired
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-zinc-300">
            {retiredCount}
          </dd>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <dt className="font-mono text-[11px] text-muted uppercase">
            Active Encrypted Storage
          </dt>
          <dd className="mt-1 font-mono text-2xl font-semibold text-zinc-100">
            {formatBytes(activeStorageBytes)}
          </dd>
        </div>
      </dl>

      {!isUnlocked && hasEncryptedLabels && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent/10 px-5 py-3">
          <p className="text-xs text-emerald-100">
            Private transfer labels are encrypted in Postgres under your KEK.
            Unlock Vault in RAM to decrypt titles, notes, and client-side search.
          </p>
          <button
            type="button"
            disabled={!canUnlockWithPassword}
            onClick={openUnlockModal}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
          >
            Unlock Vault
          </button>
        </div>
      )}

      <div className="rounded-lg border border-border bg-surface">
        {/* Filter & Search Toolbar */}
        <div className="space-y-3 border-b border-border px-6 py-4">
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
                    className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? "border-accent/50 bg-accent/10 text-accent"
                        : "border-border bg-canvas text-zinc-300 hover:border-zinc-600"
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
              <input
                type="search"
                aria-label="Search transfers by private label, tag, or UUID"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isUnlocked
                    ? "Search label, tag, note, or UUID..."
                    : "Search by UUID (unlock for labels)..."
                }
                className="w-64 rounded-md border border-border bg-canvas px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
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
                  className={`rounded border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                    selected
                      ? "border-accent/40 bg-accent/10 text-accent"
                      : "border-border bg-canvas text-muted hover:text-zinc-200"
                  }`}
                >
                  {ch.label}
                </button>
              );
            })}
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mx-6 mt-4 rounded-md border border-danger/40 bg-danger/10 p-3 text-xs text-rose-200"
          >
            {errorMessage}
          </div>
        )}

        {filteredTransfers.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-mono text-sm text-zinc-300">
              No transfers match this filter.
            </p>
            <p className="mt-1 text-xs text-muted">
              Create an encrypted secret or file transfer to track live status
              and manage burn switches here.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              {(activeTab !== "all" ||
                channelFilter !== "all" ||
                searchQuery.trim() !== "") && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("all");
                    setChannelFilter("all");
                    setSearchQuery("");
                  }}
                  className="rounded-md border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-zinc-500"
                >
                  Reset Filters
                </button>
              )}
              <Link
                href="/app/send"
                className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                Send Encrypted Transfer
              </Link>
            </div>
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
                  className="flex cursor-pointer flex-col gap-4 px-6 py-4 transition-colors hover:bg-elevated/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge liveStatus={item.liveStatus} />
                      <span className="inline-flex rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[11px] text-zinc-300 uppercase">
                        {getChannelLabel(item)}
                      </span>
                      {item.emailSentAt ? (
                        <span className="inline-flex rounded border border-accent/30 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                          Email Sent
                        </span>
                      ) : item.deliveryMode === "split_key_email" ? (
                        <span className="inline-flex rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning uppercase">
                          Email Pending
                        </span>
                      ) : null}
                      {item.burnAfterView && (
                        <span className="inline-flex rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning uppercase">
                          Burn After View
                        </span>
                      )}
                      {dec ? (
                        <span className="text-sm font-medium text-zinc-100">
                          {dec.label}
                        </span>
                      ) : (
                        <span className="font-mono text-xs break-all text-zinc-200">
                          {item.id}
                        </span>
                      )}
                      {!isUnlocked && item.encryptedSenderLabel && (
                        <span className="inline-flex rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-muted uppercase">
                          Locked Label
                        </span>
                      )}
                    </div>

                    {dec && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-muted">
                          {item.id}
                        </span>
                        {dec.tags?.map((tag) => (
                          <span
                            key={tag}
                            className="rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                          >
                            #{tag}
                          </span>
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
                    <button
                      type="button"
                      onClick={() => setSelectedTransferId(item.id)}
                      className="rounded border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-accent/60 hover:text-accent"
                    >
                      Inspect
                    </button>
                    {canRevoke &&
                      (isConfirming ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBurning}
                            onClick={() => handleConfirmBurn(item.id)}
                            className="rounded border border-danger/50 bg-danger px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-rose-400 disabled:opacity-50"
                          >
                            {isBurning ? "Purging..." : "Confirm Burn"}
                          </button>
                          <button
                            type="button"
                            disabled={isBurning}
                            onClick={() => setConfirmingBurnId(null)}
                            className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-zinc-500"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmingBurnId(item.id);
                            setErrorMessage(null);
                          }}
                          className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/20"
                        >
                          Revoke / Burn Now
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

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
