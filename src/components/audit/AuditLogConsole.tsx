"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DownloadIcon,
  EmptyState,
  FileCheckIcon,
  Input,
  SectionHeader,
  Select,
  ShieldIcon,
  Tabs,
  type TabItem,
} from "@/components/ui";
import {
  type AuditChainEntry,
  type AuditChainVerificationResult,
  verifyAuditChain,
} from "@/lib/audit/chain";
import {
  type GovernanceAuditEntry,
  type GovernanceChainVerificationResult,
  verifyGovernanceAuditChain,
} from "@/lib/audit/governance";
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

export interface AuditOrgOption {
  id: string;
  name: string;
}

export interface ReceiptResourceItem {
  kind: "transfer" | "room" | "attestation";
  id: string;
  subtitle: string;
  createdAt: string;
}

interface SerializedGovernanceEvent {
  seq: number;
  id: string;
  scope_type: "user" | "org";
  scope_id: string;
  actor_user_id: string | null;
  event_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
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
  organizations?: readonly AuditOrgOption[];
  receiptResources?: readonly ReceiptResourceItem[];
}

const EVENT_TYPE_OPTIONS = [
  "all",
  "created",
  "revealed",
  "downloaded",
  "attested",
  "failed_pin",
  "burned_manual",
  "burned_auto",
  "expired_purged",
] as const;

function EventBadge({ eventType }: { eventType: string }) {
  switch (eventType) {
    case "created":
      return <Badge variant="accent">created</Badge>;
    case "revealed":
    case "downloaded":
      return <Badge variant="accent">{eventType}</Badge>;
    case "burned_manual":
    case "burned_auto":
    case "failed_pin":
      return <Badge variant="danger">{eventType}</Badge>;
    default:
      return <Badge variant="neutral">{eventType}</Badge>;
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

function toGovChainEntry(ev: SerializedGovernanceEvent): GovernanceAuditEntry {
  return {
    seq: ev.seq,
    id: ev.id,
    scopeType: ev.scope_type,
    scopeId: ev.scope_id,
    actorUserId: ev.actor_user_id,
    eventType: ev.event_type,
    targetId: ev.target_id,
    metadata: ev.metadata,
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
  organizations = [],
  receiptResources = [],
}: AuditLogConsoleProps) {
  const {
    userId,
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    getKek,
    openUnlockModal,
  } = useVaultKey();
  const canUnlockVault = canUnlockWithPassword || canUnlockWithPasskeyPrf;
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

  // Governance audit state
  const [govScope, setGovScope] = useState<string>("user");
  const [govEvents, setGovEvents] = useState<SerializedGovernanceEvent[]>([]);
  const [govLoading, setGovLoading] = useState(false);
  const [govVerifying, setGovVerifying] = useState(false);
  const [govError, setGovError] = useState<string | null>(null);
  const [govVerification, setGovVerification] =
    useState<GovernanceChainVerificationResult | null>(null);

  // Receipts & compliance pack state
  const [receiptBusyId, setReceiptBusyId] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [packBusy, setPackBusy] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);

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

  useEffect(() => {
    let active = true;
    const isUserScope = govScope === "user";
    const qs = isUserScope
      ? "scope=user"
      : `scope=org&org_id=${encodeURIComponent(govScope)}`;

    void (async () => {
      if (!active) return;
      setGovLoading(true);
      setGovError(null);
      setGovVerification(null);
      try {
        const res = await fetch(`/api/audit/governance?${qs}`, {
          cache: "no-store",
        });
        const data = (await res.json().catch(() => null)) as {
          error?: string;
          events?: SerializedGovernanceEvent[];
        } | null;
        if (!res.ok) {
          throw new Error(data?.error ?? "Failed to load governance audit.");
        }
        if (active) {
          setGovEvents(data?.events ?? []);
        }
      } catch (err) {
        if (active) {
          setGovError(
            err instanceof Error
              ? err.message
              : "Failed to load governance audit.",
          );
        }
      } finally {
        if (active) setGovLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [govScope]);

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
        throw new Error(
          `Failed to fetch verification chain (HTTP ${res.status}).`,
        );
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

  async function handleVerifyGovernanceChain() {
    setGovVerifying(true);
    setGovError(null);
    setGovVerification(null);

    const isUserScope = govScope === "user";
    const qs = isUserScope
      ? "scope=user&verify=1"
      : `scope=org&org_id=${encodeURIComponent(govScope)}&verify=1`;

    try {
      const res = await fetch(`/api/audit/governance?${qs}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(
          `Failed to fetch governance chain (HTTP ${res.status}).`,
        );
      }
      const payload = (await res.json()) as {
        scope: "user" | "org";
        scope_id: string;
        events: SerializedGovernanceEvent[];
      };
      const result = await verifyGovernanceAuditChain(
        payload.events.map(toGovChainEntry),
        payload.scope,
        payload.scope_id,
      );
      setGovVerification(result);
    } catch (err) {
      setGovError(
        err instanceof Error
          ? err.message
          : "Failed to verify governance audit chain.",
      );
    } finally {
      setGovVerifying(false);
    }
  }

  function triggerBlobDownload(
    filename: string,
    content: string,
    mimeType: string,
  ) {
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

  function handleExportGovJson() {
    const dateSlug = new Date().toISOString().slice(0, 10);
    const payload = {
      exported_at: new Date().toISOString(),
      chain_version: "gateward-gov-audit-v1",
      scope: govScope === "user" ? "user" : "org",
      event_count: govEvents.length,
      events: govEvents,
    };
    triggerBlobDownload(
      `gateward-governance-log-${dateSlug}.json`,
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8",
    );
  }

  async function handleExportCompliancePack(targetScope: "user" | string) {
    if (packBusy) return;
    setPackBusy(true);
    setPackError(null);
    try {
      const params = new URLSearchParams();
      params.set("download", "1");
      if (targetScope !== "user") {
        params.set("org_id", targetScope);
      }
      if (fromDate) {
        params.set("from", `${fromDate}T00:00:00.000Z`);
      }
      if (toDate) {
        params.set("to", `${toDate}T23:59:59.999Z`);
      }
      const res = await fetch(`/api/audit/compliance-pack?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? `Failed to export compliance pack (HTTP ${res.status}).`,
        );
      }
      const jsonText = await res.text();
      const dateSlug = new Date().toISOString().slice(0, 10);
      const scopeSlug = targetScope === "user" ? "user" : "org";
      triggerBlobDownload(
        `gateward-compliance-pack-${scopeSlug}-${dateSlug}.json`,
        jsonText,
        "application/json;charset=utf-8",
      );
    } catch (err) {
      setPackError(
        err instanceof Error ? err.message : "Failed to export compliance pack.",
      );
    } finally {
      setPackBusy(false);
    }
  }

  async function handleDownloadReceipt(item: ReceiptResourceItem) {
    setReceiptBusyId(item.id);
    setReceiptError(null);
    try {
      const endpoint =
        item.kind === "room"
          ? `/api/rooms/${item.id}/receipt`
          : item.kind === "attestation"
            ? `/api/transfers/${item.id}/attestation`
            : `/api/transfers/${item.id}/receipt`;
      const res = await fetch(endpoint, { cache: "no-store" });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? `Unable to fetch signed receipt (HTTP ${res.status}).`,
        );
      }
      const jsonText = await res.text();
      const filename =
        item.kind === "attestation"
          ? `gateward-attestation-${item.id}.json`
          : `gateward-${item.kind}-receipt-${item.id}.json`;
      triggerBlobDownload(
        filename,
        jsonText,
        "application/json;charset=utf-8",
      );
    } catch (err) {
      setReceiptError(
        err instanceof Error ? err.message : "Failed to download receipt.",
      );
    } finally {
      setReceiptBusyId(null);
    }
  }

  const tabItems: TabItem[] = [
    {
      id: "transfer",
      label: "Transfer Audit",
      badge: (
        <Badge variant="neutral" size="sm">
          {events.length}
        </Badge>
      ),
      content: (
        <div className="space-y-4">
          {verifyError && (
            <AlertBanner
              variant="danger"
              onDismiss={() => setVerifyError(null)}
            >
              {verifyError}
            </AlertBanner>
          )}

          {verificationResult && (
            <AlertBanner
              variant={verificationResult.valid ? "success" : "danger"}
              title={
                verificationResult.valid
                  ? "SHA-256 Audit Chain Verified"
                  : "Chain Integrity Failure"
              }
            >
              {verificationResult.valid ? (
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                  <span>
                    {verificationResult.ownChainChecked}/
                    {verificationResult.totalChecked} chained events intact
                    (recomputed via browser Web Crypto SHA-256)
                  </span>
                  {verificationResult.headHash && (
                    <span className="text-accent">
                      GENESIS → {verificationResult.headHash.slice(0, 16)}…
                    </span>
                  )}
                </div>
              ) : (
                <span className="font-mono">
                  {verificationResult.reason} (seq #
                  {verificationResult.brokenAtSeq})
                </span>
              )}
            </AlertBanner>
          )}

          <Card padding="none">
            <div className="space-y-3 border-b border-border px-5 py-4">
              <div className="grid gap-3 md:grid-cols-4">
                <Input
                  type="search"
                  aria-label="Search audit events"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isUnlocked
                      ? "Search label, transfer UUID, or hash..."
                      : "Search transfer UUID, IP hash, or digest..."
                  }
                  wrapperClassName="md:col-span-2"
                  className="py-1.5 text-xs"
                />
                <Select
                  aria-label="Filter by event type"
                  value={eventTypeFilter}
                  onChange={(e) => setEventTypeFilter(e.target.value)}
                  className="py-1.5 text-xs"
                >
                  {EVENT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt === "all" ? "All Event Types" : opt}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter by chain scope"
                  value={scopeFilter}
                  onChange={(e) =>
                    setScopeFilter(e.target.value === "mine" ? "mine" : "all")
                  }
                  className="py-1.5 text-xs"
                >
                  <option value="all">All Visible Events</option>
                  <option value="mine">My Chain Only</option>
                </Select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                  <label htmlFor="audit-from-date">From (UTC):</label>
                  <input
                    id="audit-from-date"
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="rounded-md border border-border bg-canvas px-2 py-1 text-xs text-fg focus:border-accent focus:outline-none"
                  />
                  <label htmlFor="audit-to-date" className="ml-2">
                    To (UTC):
                  </label>
                  <input
                    id="audit-to-date"
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="rounded-md border border-border bg-canvas px-2 py-1 text-xs text-fg focus:border-accent focus:outline-none"
                  />
                  {(searchQuery ||
                    eventTypeFilter !== "all" ||
                    scopeFilter !== "all" ||
                    fromDate ||
                    toDate) && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSearchQuery("");
                        setEventTypeFilter("all");
                        setScopeFilter("all");
                        setFromDate("");
                        setToDate("");
                      }}
                    >
                      Clear
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {!isUnlocked &&
                    Object.keys(encryptedTransferLabels).length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!canUnlockVault}
                        onClick={openUnlockModal}
                      >
                        Unlock Vault for private labels
                      </Button>
                    )}
                  <span className="font-mono text-xs text-muted">
                    {filteredEvents.length} events
                  </span>
                </div>
              </div>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<FileCheckIcon className="h-5 w-5" />}
                  title="No audit events match your filter criteria"
                  description="Creation, reveal, PIN-failure, and burn events appear here as transfers are exchanged."
                  action={
                    <Link
                      href="/app/send"
                      className={buttonStyles({ variant: "primary", size: "sm" })}
                    >
                      Send Encrypted Transfer
                    </Link>
                  }
                />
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
                                <p className="font-medium text-fg">
                                  {dec.label}
                                </p>
                                <p className="font-mono text-[11px] text-muted">
                                  {row.transfer_id}
                                </p>
                              </div>
                            ) : (
                              <span className="font-mono text-fg-secondary">
                                {row.transfer_id ?? "—"}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono whitespace-nowrap">
                            <Badge
                              variant={row.is_own_chain ? "accent" : "neutral"}
                              size="sm"
                            >
                              {row.is_own_chain ? "My Chain" : "Peer Chain"}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 font-mono whitespace-nowrap text-muted">
                            {row.ip_hash_prefix}
                          </td>
                          <td className="px-4 py-3 font-mono whitespace-nowrap text-fg-secondary">
                            {row.event_hash.slice(0, 12)}…
                          </td>
                          <td className="px-4 py-3 font-mono whitespace-nowrap text-fg-secondary">
                            {row.created_at}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ),
    },
    {
      id: "governance",
      label: "Governance Audit",
      badge: (
        <Badge variant="neutral" size="sm">
          {govEvents.length}
        </Badge>
      ),
      content: (
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-end justify-between gap-4">
              <Select
                id="gov-scope-select"
                label="Governance Audit Chain Scope"
                value={govScope}
                onChange={(e) => setGovScope(e.target.value)}
                wrapperClassName="min-w-64"
              >
                <option value="user">Personal Account Governance Chain</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    Organization: {org.name}
                  </option>
                ))}
              </Select>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={govVerifying}
                  onClick={() => void handleVerifyGovernanceChain()}
                >
                  {govVerifying
                    ? "Verifying Governance Chain..."
                    : "Verify Governance Chain"}
                </Button>
                {canExportAudit && (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={govEvents.length === 0}
                      onClick={handleExportGovJson}
                    >
                      Export Governance JSON
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={packBusy}
                      onClick={() => void handleExportCompliancePack(govScope)}
                    >
                      Export compliance pack
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          {govError && (
            <AlertBanner variant="danger" onDismiss={() => setGovError(null)}>
              {govError}
            </AlertBanner>
          )}

          {govVerification && (
            <AlertBanner
              variant={govVerification.valid ? "success" : "danger"}
              title={
                govVerification.valid
                  ? "Governance SHA-256 Chain Verified"
                  : "Governance Chain Integrity Failure"
              }
            >
              {govVerification.valid ? (
                <span className="font-mono">
                  {govVerification.totalChecked} governance events verified
                  intact via browser Web Crypto SHA-256.
                </span>
              ) : (
                <span className="font-mono">
                  {govVerification.reason} (seq #{govVerification.brokenAtSeq})
                </span>
              )}
            </AlertBanner>
          )}

          <Card padding="none">
            {govLoading ? (
              <CardContent>
                <p className="font-mono text-xs text-muted">
                  Loading governance events...
                </p>
              </CardContent>
            ) : govEvents.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<ShieldIcon className="h-5 w-5" />}
                  title="No governance events recorded in this scope"
                  description="API key creation, session revocation, password rotation, team RBAC updates, and policy changes are hashed here."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-canvas font-mono text-[11px] text-muted uppercase">
                      <th className="px-4 py-3">Seq</th>
                      <th className="px-4 py-3">Event</th>
                      <th className="px-4 py-3">Target</th>
                      <th className="px-4 py-3">IP Hash</th>
                      <th className="px-4 py-3">SHA-256 Digest</th>
                      <th className="px-4 py-3">Timestamp (UTC)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {govEvents.map((ev) => (
                      <tr key={ev.id} className="hover:bg-elevated/40">
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-muted">
                          #{ev.seq}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <Badge variant="info">{ev.event_type}</Badge>
                        </td>
                        <td className="px-4 py-3 font-mono text-fg-secondary">
                          {ev.target_id ?? "—"}
                        </td>
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-muted">
                          {ev.ip_hash_prefix}
                        </td>
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-fg-secondary">
                          {ev.event_hash.slice(0, 12)}…
                        </td>
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-fg-secondary">
                          {ev.created_at}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ),
    },
    {
      id: "receipts",
      label: "Receipts",
      badge: (
        <Badge variant="neutral" size="sm">
          {receiptResources.length}
        </Badge>
      ),
      content: (
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Signed Ed25519 Receipts</CardTitle>
                <p className="mt-1 text-xs text-muted">
                  Download verifiable zero-knowledge JSON receipts for your
                  transfers and exchange rooms, or verify any receipt file
                  offline.
                </p>
              </div>
              <Link
                href="/verify"
                className={buttonStyles({ variant: "secondary", size: "sm" })}
              >
                Open Verification Lab
              </Link>
            </CardHeader>
          </Card>

          {receiptError && (
            <AlertBanner
              variant="danger"
              onDismiss={() => setReceiptError(null)}
            >
              {receiptError}
            </AlertBanner>
          )}

          {receiptResources.length === 0 ? (
            <EmptyState
              icon={<FileCheckIcon className="h-5 w-5" />}
              title="No transfers or rooms to issue receipts for"
              description="Send a transfer or create an exchange room to download its Ed25519 proof-of-delivery or burn receipt."
            />
          ) : (
            <Card padding="none">
              <div className="divide-y divide-border">
                {receiptResources.map((item) => (
                  <div
                    key={`${item.kind}-${item.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            item.kind === "room"
                              ? "info"
                              : item.kind === "attestation"
                                ? "warning"
                                : "accent"
                          }
                          size="sm"
                        >
                          {item.kind}
                        </Badge>
                        <span className="font-mono font-semibold text-fg">
                          {item.id}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-muted">
                        {item.subtitle} ·{" "}
                        {new Date(item.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={receiptBusyId === item.id}
                      onClick={() => void handleDownloadReceipt(item)}
                      leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                    >
                      Download Receipt
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <SectionHeader
        as="h1"
        eyebrow="SHA-256 Hash-Chained Trail"
        title="Audit Log & Chain Integrity"
        description="Every lifecycle event is serialized with PostgreSQL advisory locks and linked via SHA-256 digests. Verify integrity directly in your browser or export logs for offline verification."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={isVerifying}
              onClick={() => void handleVerifyChainIntegrity()}
            >
              {isVerifying
                ? "Verifying SHA-256 Chain..."
                : "Verify Chain Integrity"}
            </Button>
            {canExportAudit ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={filteredEvents.length === 0}
                  onClick={handleExportJson}
                >
                  Export JSON
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={filteredEvents.length === 0}
                  onClick={handleExportCsv}
                >
                  Export CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={packBusy}
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  onClick={() => void handleExportCompliancePack("user")}
                >
                  Export compliance pack
                </Button>
              </>
            ) : (
              <Link
                href="/app/billing"
                className={buttonStyles({ variant: "outline", size: "sm" })}
              >
                Export CSV / JSON (Pro)
              </Link>
            )}
          </div>
        }
      />

      {packError && (
        <AlertBanner variant="danger" onDismiss={() => setPackError(null)}>
          {packError}
        </AlertBanner>
      )}

      <Tabs
        items={tabItems}
        defaultValue="transfer"
        ariaLabel="Audit and Compliance Views"
      />
    </div>
  );
}
