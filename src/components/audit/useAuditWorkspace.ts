"use client";

import { useEffect, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  toChainEntry,
  toGovChainEntry,
  triggerBlobDownload,
  escapeCsvField,
  type ReceiptResourceItem,
  type SerializedAuditEvent,
  type SerializedGovernanceEvent,
} from "@/components/audit/types";
import {
  type AuditChainVerificationResult,
  verifyAuditChain,
} from "@/lib/audit/chain";
import {
  type GovernanceChainVerificationResult,
  verifyGovernanceAuditChain,
} from "@/lib/audit/governance";
import {
  decodeBase64Url,
  decryptTransferLabel,
  type TransferLabelPayload,
} from "@/lib/crypto";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";

interface UseAuditWorkspaceParams {
  initialEvents: SerializedAuditEvent[];
  currentUserId: string;
  planTier: PlanTier;
  encryptedTransferLabels: Record<string, string>;
}

export function useAuditWorkspace({
  initialEvents,
  currentUserId,
  planTier,
  encryptedTransferLabels,
}: UseAuditWorkspaceParams) {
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

  const [govScope, setGovScope] = useState<string>("user");
  const [govEvents, setGovEvents] = useState<SerializedGovernanceEvent[]>([]);
  const [govLoading, setGovLoading] = useState(false);
  const [govVerifying, setGovVerifying] = useState(false);
  const [govError, setGovError] = useState<string | null>(null);
  const [govVerification, setGovVerification] =
    useState<GovernanceChainVerificationResult | null>(null);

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

  function clearFilters() {
    setSearchQuery("");
    setEventTypeFilter("all");
    setScopeFilter("all");
    setFromDate("");
    setToDate("");
  }

  async function handleVerifyChainIntegrity() {
    setIsVerifying(true);
    setVerifyError(null);
    setVerificationResult(null);

    try {
      const allEvents: SerializedAuditEvent[] = [];
      let afterSeq: number | null = null;
      const MAX_VERIFY_PAGES = 50;

      for (let page = 0; page < MAX_VERIFY_PAGES; page += 1) {
        const qs =
          afterSeq === null ? "verify=1" : `verify=1&after_seq=${afterSeq}`;
        const res = await fetch(`/api/audit?${qs}`, { cache: "no-store" });
        if (!res.ok) {
          throw new Error(
            `Failed to fetch verification chain (HTTP ${res.status}).`,
          );
        }
        const payload = (await res.json()) as {
          events: SerializedAuditEvent[];
          has_more?: boolean;
          next_after_seq?: number | null;
        };
        allEvents.push(...payload.events);
        if (!payload.has_more || payload.next_after_seq == null) {
          break;
        }
        afterSeq = payload.next_after_seq;
      }

      const entries = allEvents.map(toChainEntry);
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
    const baseQs = isUserScope
      ? "scope=user&verify=1"
      : `scope=org&org_id=${encodeURIComponent(govScope)}&verify=1`;

    try {
      const allEvents: SerializedGovernanceEvent[] = [];
      let resolvedScope: "user" | "org" = isUserScope ? "user" : "org";
      let resolvedScopeId = isUserScope ? currentUserId : govScope;
      let afterSeq: number | null = null;
      const MAX_VERIFY_PAGES = 50;

      for (let page = 0; page < MAX_VERIFY_PAGES; page += 1) {
        const qs =
          afterSeq === null ? baseQs : `${baseQs}&after_seq=${afterSeq}`;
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
          has_more?: boolean;
          next_after_seq?: number | null;
        };
        resolvedScope = payload.scope;
        resolvedScopeId = payload.scope_id;
        allEvents.push(...payload.events);
        if (!payload.has_more || payload.next_after_seq == null) {
          break;
        }
        afterSeq = payload.next_after_seq;
      }

      const result = await verifyGovernanceAuditChain(
        allEvents.map(toGovChainEntry),
        resolvedScope,
        resolvedScopeId,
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
    setReceiptBusyId(`${item.kind}-${item.id}`);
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

  return {
    isUnlocked,
    canUnlockVault,
    canExportAudit,
    openUnlockModal,
    events,
    filteredEvents,
    visibleLabels,
    hasEncryptedLabels: Object.keys(encryptedTransferLabels).length > 0,
    searchQuery,
    setSearchQuery,
    eventTypeFilter,
    setEventTypeFilter,
    scopeFilter,
    setScopeFilter,
    fromDate,
    setFromDate,
    toDate,
    setToDate,
    clearFilters,
    isVerifying,
    verifyError,
    setVerifyError,
    verificationResult,
    govScope,
    setGovScope,
    govEvents,
    govLoading,
    govVerifying,
    govError,
    setGovError,
    govVerification,
    receiptBusyId,
    receiptError,
    setReceiptError,
    packBusy,
    packError,
    setPackError,
    handleVerifyChainIntegrity,
    handleVerifyGovernanceChain,
    handleExportJson,
    handleExportCsv,
    handleExportGovJson,
    handleExportCompliancePack,
    handleDownloadReceipt,
  };
}
