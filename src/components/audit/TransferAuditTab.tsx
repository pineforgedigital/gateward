"use client";

import Link from "next/link";
import {
  EVENT_TYPE_OPTIONS,
  type SerializedAuditEvent,
} from "@/components/audit/types";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  EmptyState,
  FileCheckIcon,
  Input,
  Select,
} from "@/components/ui";
import type { AuditChainVerificationResult } from "@/lib/audit/chain";
import type { TransferLabelPayload } from "@/lib/crypto";

const EVENT_TYPE_LABELS: Record<string, string> = {
  created: "Created",
  revealed: "Revealed",
  downloaded: "Downloaded",
  burned_manual: "Deleted manually",
  burned_auto: "Auto-deleted",
  failed_pin: "Failed passcode",
};

function formatEventLabel(eventType: string): string {
  const mapped = EVENT_TYPE_LABELS[eventType];
  if (mapped) return mapped;
  const spaced = eventType.replaceAll("_", " ").trim();
  return spaced ? `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}` : "Event";
}

function EventBadge({ eventType }: { eventType: string }) {
  const label = formatEventLabel(eventType);
  switch (eventType) {
    case "created":
      return <Badge variant="accent">{label}</Badge>;
    case "revealed":
    case "downloaded":
      return <Badge variant="accent">{label}</Badge>;
    case "burned_manual":
    case "burned_auto":
    case "failed_pin":
      return <Badge variant="danger">{label}</Badge>;
    default:
      return <Badge variant="neutral">{label}</Badge>;
  }
}

interface TransferAuditTabProps {
  verifyError: string | null;
  onDismissVerifyError: () => void;
  verificationResult: AuditChainVerificationResult | null;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  eventTypeFilter: string;
  onEventTypeFilterChange: (value: string) => void;
  scopeFilter: "all" | "mine";
  onScopeFilterChange: (value: "all" | "mine") => void;
  fromDate: string;
  onFromDateChange: (value: string) => void;
  toDate: string;
  onToDateChange: (value: string) => void;
  onClearFilters: () => void;
  isUnlocked: boolean;
  hasEncryptedLabels: boolean;
  canUnlockVault: boolean;
  onOpenUnlockModal: () => void;
  filteredEvents: readonly SerializedAuditEvent[];
  visibleLabels: Record<string, TransferLabelPayload>;
}

export function TransferAuditTab({
  verifyError,
  onDismissVerifyError,
  verificationResult,
  searchQuery,
  onSearchQueryChange,
  eventTypeFilter,
  onEventTypeFilterChange,
  scopeFilter,
  onScopeFilterChange,
  fromDate,
  onFromDateChange,
  toDate,
  onToDateChange,
  onClearFilters,
  isUnlocked,
  hasEncryptedLabels,
  canUnlockVault,
  onOpenUnlockModal,
  filteredEvents,
  visibleLabels,
}: TransferAuditTabProps) {
  return (
    <div className="space-y-4">
      {verifyError && (
        <AlertBanner variant="danger" onDismiss={onDismissVerifyError}>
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
              onChange={(e) => onSearchQueryChange(e.target.value)}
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
              onChange={(e) => onEventTypeFilterChange(e.target.value)}
              className="py-1.5 text-xs"
            >
              {EVENT_TYPE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === "all" ? "All Event Types" : formatEventLabel(opt)}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by chain scope"
              value={scopeFilter}
              onChange={(e) =>
                onScopeFilterChange(e.target.value === "mine" ? "mine" : "all")
              }
              className="py-1.5 text-xs"
            >
              <option value="all">All Visible Events</option>
              <option value="mine">My Chain Only</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <label htmlFor="audit-from-date">From (UTC):</label>
                <input
                  id="audit-from-date"
                  type="date"
                  value={fromDate}
                  onChange={(e) => onFromDateChange(e.target.value)}
                  className="rounded-lg border border-border bg-canvas px-2 py-1 text-xs text-fg focus:border-accent focus:outline-none"
                />
              </span>
              <span className="inline-flex items-center gap-1.5">
                <label htmlFor="audit-to-date">To (UTC):</label>
                <input
                  id="audit-to-date"
                  type="date"
                  value={toDate}
                  onChange={(e) => onToDateChange(e.target.value)}
                  className="rounded-lg border border-border bg-canvas px-2 py-1 text-xs text-fg focus:border-accent focus:outline-none"
                />
              </span>
              {(searchQuery ||
                eventTypeFilter !== "all" ||
                scopeFilter !== "all" ||
                fromDate ||
                toDate) && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onClearFilters}
                >
                  Clear
                </Button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {!isUnlocked && hasEncryptedLabels && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!canUnlockVault}
                  onClick={onOpenUnlockModal}
                >
                  Unlock Vault for private labels
                </Button>
              )}
              <span className="text-xs font-medium tabular-nums text-muted">
                {filteredEvents.length}{" "}
                {filteredEvents.length === 1 ? "event" : "events"}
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
          <>
            <div className="divide-y divide-border md:hidden">
              {filteredEvents.map((row) => {
                const dec = row.transfer_id
                  ? visibleLabels[row.transfer_id]
                  : undefined;
                return (
                  <div key={row.id} className="min-w-0 space-y-2 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-muted">#{row.seq}</span>
                        <EventBadge eventType={row.event_type} />
                      </div>
                      <Badge
                        variant={row.is_own_chain ? "accent" : "neutral"}
                        size="sm"
                      >
                        {row.is_own_chain ? "My Chain" : "Peer Chain"}
                      </Badge>
                    </div>
                    {dec ? (
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-medium text-fg">{dec.label}</p>
                        <p className="break-all font-mono text-[11px] text-muted">
                          {row.transfer_id}
                        </p>
                      </div>
                    ) : (
                      <p className="break-all font-mono text-fg-secondary">
                        {row.transfer_id ?? "-"}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="font-mono">
                        Hash {row.event_hash.slice(0, 12)}…
                      </span>
                      <span className="font-mono">{row.created_at}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-canvas text-xs font-medium text-muted">
                    <th className="px-4 py-3">Seq</th>
                    <th className="px-4 py-3">Event</th>
                    <th className="px-4 py-3">Transfer</th>
                    <th className="px-4 py-3">Chain</th>
                    <th className="px-4 py-3">IP hash</th>
                    <th className="px-4 py-3">Verification hash</th>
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
                              <p className="font-medium text-fg">{dec.label}</p>
                              <p className="font-mono text-[11px] text-muted">
                                {row.transfer_id}
                              </p>
                            </div>
                          ) : (
                            <span className="font-mono text-fg-secondary">
                              {row.transfer_id ?? "-"}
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
          </>
        )}
      </Card>
    </div>
  );
}
