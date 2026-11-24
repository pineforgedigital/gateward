"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatBytes } from "@/lib/transfers/format";
import {
  formatRemainingTime,
  matchesStatusFilter,
  type DashboardTransferItem,
  type LiveTransferStatus,
} from "@/lib/transfers/status";

type DashboardTab = "all" | "active" | "expired" | "burned";

const FILTER_TABS: readonly { id: DashboardTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "expired", label: "Expired" },
  { id: "burned", label: "Burned" },
];

function getChannelLabel(item: DashboardTransferItem): string {
  if (item.direction === "outbound_link") {
    return item.deliveryMode === "split_key_email"
      ? "Split-Key Email"
      : "Magic Link";
  }
  if (item.direction === "inbound_dropbox") {
    return "Dropbox";
  }
  return "Contact Drop";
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
  const [transfers, setTransfers] =
    useState<DashboardTransferItem[]>(initialTransfers);
  const [activeTab, setActiveTab] = useState<DashboardTab>("all");
  const [nowMs, setNowMs] = useState(initialNowMs);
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

  const filteredTransfers = transfers.filter((item) =>
    matchesStatusFilter(item.liveStatus, activeTab),
  );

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
            Monitor expiration timers and revoke encrypted payloads instantly
            before expiry.
          </p>
        </div>

        <Link
          href="/app/send"
          className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
        >
          New Encrypted Transfer
        </Link>
      </div>

      <div className="rounded-lg border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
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

          <span className="font-mono text-xs text-muted">
            {filteredTransfers.length} shown
          </span>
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
              {activeTab !== "all" && (
                <button
                  type="button"
                  onClick={() => setActiveTab("all")}
                  className="rounded-md border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-zinc-500"
                >
                  Show All Transfers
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

              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-4 px-6 py-4 transition-colors hover:bg-elevated/40 lg:flex-row lg:items-center lg:justify-between"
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
                      <span className="font-mono text-xs break-all text-zinc-200">
                        {item.id}
                      </span>
                    </div>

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

                  <div className="flex shrink-0 items-center gap-2">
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
    </div>
  );
}
