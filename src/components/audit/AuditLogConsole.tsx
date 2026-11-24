"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  type AuditChainEntry,
  type AuditChainVerificationResult,
  verifyAuditChain,
} from "@/lib/audit/chain";
import {
  decodeBase64Url,
  decryptTransferLabel,
  type TransferLabelPayload,
} from "@/lib/crypto";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";

export interface SerializedAuditEvent {
  seq: number;
  id: string;
  chain_user_id: string | null;
  is_own_chain: boolean;
  transfer_id: string | null;
  actor_user_id: string | null;
  event_type: string;
  ip_hash_prefix: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: string;
}

interface AuditLogConsoleProps {
  initialEvents: SerializedAuditEvent[];
  currentUserId: string;
  planTier: PlanTier;
  encryptedTransferLabels: Record<string, string>;
}

const EVENT_TYPE_OPTIONS = [
  "all",
  "created",
  "revealed",
  "downloaded",
  "failed_pin",
  "burned_manual",
  "burned_auto",
  "expired_purged",
] as const;

function EventBadge({ eventType }: { eventType: string }) {
  switch (eventType) {
    case "created":
      return (
        <span className="inline-flex rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
          created
        </span>
      );
    case "revealed":
    case "downloaded":
      return (
        <span className="inline-flex rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300 uppercase">
          {eventType}
        </span>
      );
    case "burned_manual":
    case "burned_auto":
    case "failed_pin":
      return (
        <span className="inline-flex rounded border border-danger/40 bg-danger/10 px-2 py-0.5 font-mono text-[11px] text-danger uppercase">
          {eventType}
        </span>
      );
    default:
      return (
        <span className="inline-flex rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[11px] text-muted uppercase">
          {eventType}
        </span>
      );
  }
}

function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function toChainEntry(ev: SerializedAuditEvent): AuditChainEntry {
  return {
    seq: ev.seq,
    id: ev.id,
    chainUserId: ev.chain_user_id,
    transferId: ev.transfer_id,
    actorUserId: ev.actor_user_id,
    eventType: ev.event_type,
    ipHashPrefix: ev.ip_hash_prefix,
    createdAt: ev.created_at,
    prevEventHash: ev.prev_event_hash,
    eventHash: ev.event_hash,
  };
}

export function AuditLogConsole({
  initialEvents,
  currentUserId,
  planTier,
  encryptedTransferLabels,
}: AuditLogConsoleProps) {
  const { userId, isUnlocked, canUnlockWithPassword, getKek, openUnlockModal } =
    useVaultKey();
  const canExportAudit = getPlanLimits(planTier).auditExport;

  const [events] = useState<SerializedAuditEvent[]>(initialEvents);
  const [decryptedLabels, setDecryptedLabels] = useState<
    Record<string, TransferLabelPayload>
  >({});

  const [searchQuery, setSearchQuery] = useState("");
  const [eventTypeFilter, setEventTypeFilter] = useState<string>("all");
  const [scopeFilter, setScopeFilter] = useState<"all" | "mine">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verificationResult, setVerificationResult] =
    useState<AuditChainVerificationResult | null>(null);

  useEffect(() => {
    const kek = getKek();
    if (!isUnlocked || !kek || !userId) {
      return;
    }

    let cancelled = false;
    async function decryptLabels() {
      const next: Record<string, TransferLabelPayload> = {};
      for (const [transferId, encoded] of Object.entries(
        encryptedTransferLabels,
      )) {
        if (!kek || !userId) continue;
        try {
          next[transferId] = await decryptTransferLabel(
            decodeBase64Url(encoded),
            kek,
            transferId,
            userId,
          );
        } catch {
          // Skip invalid or unowned blobs.
        }
      }
      if (!cancelled) {
        setDecryptedLabels(next);
      }
    }

    void decryptLabels();
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, getKek, userId, encryptedTransferLabels]);

  const visibleLabels = isUnlocked ? decryptedLabels : {};

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const fromMs = fromDate ? Date.parse(`${fromDate}T00:00:00.000Z`) : null;
  const toMs = toDate ? Date.parse(`${toDate}T23:59:59.999Z`) : null;

  const filteredEvents = events.filter((ev) => {
    if (eventTypeFilter !== "all" && ev.event_type !== eventTypeFilter) {
      return false;
    }
    if (scopeFilter === "mine" && !ev.is_own_chain) {
      return false;
    }
    const evMs = Date.parse(ev.created_at);
    if (fromMs !== null && !Number.isNaN(fromMs) && evMs < fromMs) {
      return false;
    }
    if (toMs !== null && !Number.isNaN(toMs) && evMs > toMs) {
      return false;
    }
    if (!normalizedSearch) return true;

    if (ev.transfer_id?.toLowerCase().includes(normalizedSearch)) return true;
    if (ev.id.toLowerCase().includes(normalizedSearch)) return true;
    if (ev.ip_hash_prefix.toLowerCase().includes(normalizedSearch)) return true;
    if (ev.event_hash.toLowerCase().includes(normalizedSearch)) return true;
    if (ev.transfer_id) {
      const dec = visibleLabels[ev.transfer_id];
      if (dec?.label.toLowerCase().includes(normalizedSearch)) return true;
    }
    return false;
  });

  async function handleVerifyChainIntegrity() {
    setIsVerifying(true);
    setVerifyError(null);
    setVerificationResult(null);

    try {
      const res = await fetch("/api/audit?verify=1");
      if (!res.ok) {
        throw new Error(`Failed to fetch verification chain (HTTP ${res.status}).`);
      }
      const payload = (await res.json()) as { events: SerializedAuditEvent[] };
      const entries = payload.events.map(toChainEntry);
      const result = await verifyAuditChain(entries, currentUserId);
      setVerificationResult(result);
    } catch (error) {
      setVerifyError(
        error instanceof Error
          ? error.message
          : "Could not verify SHA-256 audit chain.",
      );
    } finally {
      setIsVerifying(false);
    }
  }

  function triggerBlobDownload(filename: string, content: string, mimeType: string) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function handleExportJson() {
    const dateSlug = new Date().toISOString().slice(0, 10);
    const payload = {
      exported_at: new Date().toISOString(),
      chain_version: "gateward-audit-v1",
      event_count: filteredEvents.length,
      events: filteredEvents,
    };
    triggerBlobDownload(
      `gateward-audit-log-${dateSlug}.json`,
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8",
    );
  }

  function handleExportCsv() {
    const dateSlug = new Date().toISOString().slice(0, 10);
    const headers = [
      "seq",
      "id",
      "chain_user_id",
      "transfer_id",
      "actor_user_id",
      "event_type",
      "ip_hash_prefix",
      "created_at",
      "prev_event_hash",
      "event_hash",
    ];
    const rows = filteredEvents.map((ev) =>
      [
        String(ev.seq),
        ev.id,
        ev.chain_user_id ?? "",
        ev.transfer_id ?? "",
        ev.actor_user_id ?? "",
        ev.event_type,
        ev.ip_hash_prefix,
        ev.created_at,
        ev.prev_event_hash,
        ev.event_hash,
      ]
        .map(escapeCsvField)
        .join(","),
    );
    triggerBlobDownload(
      `gateward-audit-log-${dateSlug}.csv`,
      [headers.join(","), ...rows].join("\n"),
      "text/csv;charset=utf-8",
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-6">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            SHA-256 Hash-Chained Trail
          </p>
          <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
            Audit Log &amp; Chain Integrity
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Every lifecycle event is serialized with PostgreSQL advisory locks
            and linked via SHA-256 digests. Verify integrity directly in your
            browser or export logs for offline verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isVerifying}
            onClick={handleVerifyChainIntegrity}
            className="rounded-md bg-accent px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
          >
            {isVerifying ? "Verifying SHA-256 Chain..." : "Verify Chain Integrity"}
          </button>
          {canExportAudit ? (
            <>
              <button
                type="button"
                disabled={filteredEvents.length === 0}
                onClick={handleExportJson}
                className="rounded-md border border-border bg-elevated px-3 py-2 text-xs font-medium text-zinc-200 hover:border-accent/60 hover:text-accent disabled:opacity-40"
              >
                Export JSON
              </button>
              <button
                type="button"
                disabled={filteredEvents.length === 0}
                onClick={handleExportCsv}
                className="rounded-md border border-border bg-elevated px-3 py-2 text-xs font-medium text-zinc-200 hover:border-accent/60 hover:text-accent disabled:opacity-40"
              >
                Export CSV
              </button>
            </>
          ) : (
            <Link
              href="/app/billing"
              className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-warning/20"
            >
              Export CSV / JSON (Pro)
            </Link>
          )}
        </div>
      </div>

      {verifyError && (
        <div
          role="alert"
          className="rounded-lg border border-danger/40 bg-danger/10 p-4 text-xs text-rose-200"
        >
          {verifyError}
        </div>
      )}

      {verificationResult && (
        <div
          role="status"
          className={`rounded-lg border p-4 font-mono text-xs ${
            verificationResult.valid
              ? "border-accent/40 bg-accent/10 text-emerald-100"
              : "border-danger/40 bg-danger/10 text-rose-200"
          }`}
        >
          {verificationResult.valid ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                CHAIN VERIFIED · {verificationResult.ownChainChecked}/
                {verificationResult.totalChecked} chained events intact (recomputed
                via browser Web Crypto SHA-256)
              </span>
              {verificationResult.headHash && (
                <span className="text-accent">
                  GENESIS → {verificationResult.headHash.slice(0, 16)}…
                </span>
              )}
            </div>
          ) : (
            <p>
              CHAIN INTEGRITY FAILURE · {verificationResult.reason} (seq #
              {verificationResult.brokenAtSeq})
            </p>
          )}
        </div>
      )}

      <div className="rounded-lg border border-border bg-surface">
        {/* Filter Toolbar */}
        <div className="space-y-3 border-b border-border px-6 py-4">
          <div className="grid gap-3 md:grid-cols-4">
            <input
              type="search"
              aria-label="Search audit events"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isUnlocked
                  ? "Search label, transfer UUID, or hash..."
                  : "Search transfer UUID, IP hash, or digest..."
              }
              className="rounded-md border border-border bg-canvas px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none md:col-span-2"
            />
            <select
              aria-label="Filter by event type"
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value)}
              className="rounded-md border border-border bg-canvas px-3 py-1.5 text-xs text-zinc-100 focus:border-accent focus:outline-none"
            >
              {EVENT_TYPE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === "all" ? "All Event Types" : opt}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by chain scope"
              value={scopeFilter}
              onChange={(e) =>
                setScopeFilter(e.target.value === "mine" ? "mine" : "all")
              }
              className="rounded-md border border-border bg-canvas px-3 py-1.5 text-xs text-zinc-100 focus:border-accent focus:outline-none"
            >
              <option value="all">All Visible Events</option>
              <option value="mine">My Chain Only</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
              <label htmlFor="audit-from-date">From (UTC):</label>
              <input
                id="audit-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded border border-border bg-canvas px-2 py-1 text-xs text-zinc-200 focus:border-accent focus:outline-none"
              />
              <label htmlFor="audit-to-date" className="ml-2">
                To (UTC):
              </label>
              <input
                id="audit-to-date"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded border border-border bg-canvas px-2 py-1 text-xs text-zinc-200 focus:border-accent focus:outline-none"
              />
              {(searchQuery ||
                eventTypeFilter !== "all" ||
                scopeFilter !== "all" ||
                fromDate ||
                toDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setEventTypeFilter("all");
                    setScopeFilter("all");
                    setFromDate("");
                    setToDate("");
                  }}
                  className="ml-2 rounded border border-border bg-elevated px-2 py-1 text-zinc-200 hover:border-zinc-500"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {!isUnlocked &&
                Object.keys(encryptedTransferLabels).length > 0 && (
                  <button
                    type="button"
                    disabled={!canUnlockWithPassword}
                    onClick={openUnlockModal}
                    className="font-mono text-[11px] text-accent hover:underline disabled:opacity-40"
                  >
                    Unlock Vault for private labels
                  </button>
                )}
              <span className="font-mono text-xs text-muted">
                {filteredEvents.length} events
              </span>
            </div>
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-mono text-sm text-zinc-300">
              No audit events match your filter criteria.
            </p>
            <p className="mt-1 text-xs text-muted">
              Creation, reveal, PIN-failure, and burn events appear here as
              transfers are exchanged.
            </p>
            <Link
              href="/app/send"
              className="mt-4 inline-flex rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
            >
              Send Encrypted Transfer
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-canvas font-mono text-[11px] text-muted uppercase">
                  <th className="px-4 py-3">Seq</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Transfer</th>
                  <th className="px-4 py-3">Chain</th>
                  <th className="px-4 py-3">IP Hash</th>
                  <th className="px-4 py-3">SHA-256 Digest</th>
                  <th className="px-4 py-3">Timestamp (UTC)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredEvents.map((row) => {
                  const dec = row.transfer_id
                    ? visibleLabels[row.transfer_id]
                    : undefined;
                  return (
                    <tr key={row.id} className="hover:bg-elevated/40">
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-muted">
                        #{row.seq}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <EventBadge eventType={row.event_type} />
                      </td>
                      <td className="px-4 py-3">
                        {dec ? (
                          <div>
                            <p className="font-medium text-zinc-100">
                              {dec.label}
                            </p>
                            <p className="font-mono text-[11px] text-muted">
                              {row.transfer_id}
                            </p>
                          </div>
                        ) : (
                          <span className="font-mono text-zinc-200">
                            {row.transfer_id ?? "—"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] uppercase ${
                            row.is_own_chain
                              ? "border-accent/30 bg-accent/10 text-accent"
                              : "border-border bg-elevated text-muted"
                          }`}
                        >
                          {row.is_own_chain ? "My Chain" : "Peer Chain"}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-muted">
                        {row.ip_hash_prefix}
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-zinc-300">
                        {row.event_hash.slice(0, 12)}…
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-zinc-300">
                        {row.created_at}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
