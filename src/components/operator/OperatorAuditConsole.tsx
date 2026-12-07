"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { redirectIfOperatorUnlockRequired } from "@/components/operator/operator-fetch";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DownloadIcon,
  SectionHeader,
  Select,
  ShieldIcon,
  useToast,
} from "@/components/ui";
import { GOVERNANCE_EVENT_TYPES } from "@/lib/audit/governance";
import type { GovernanceAuditVerifyResult } from "@/lib/operator/audit-tools";
import { formatShortTimestamp } from "@/lib/operator/format";
import type { OperatorAuditLogEntry } from "@/lib/operator/service";

interface OperatorAuditConsoleProps {
  initialData: {
    readonly events: readonly OperatorAuditLogEntry[];
    readonly total: number;
    readonly limit: number;
    readonly offset: number;
  };
}

const OPERATOR_EVENT_OPTIONS = GOVERNANCE_EVENT_TYPES.filter((eventType) =>
  eventType.startsWith("operator."),
);

function badgeVariantForEvent(
  eventType: string,
): "neutral" | "accent" | "success" | "warning" | "danger" | "info" {
  if (
    eventType === "operator.user_deleted" ||
    eventType === "operator.user_suspended" ||
    eventType === "operator.resource_takedown"
  ) {
    return "danger";
  }
  if (
    eventType === "operator.settings_updated" ||
    eventType === "operator.user_sessions_revoked" ||
    eventType === "operator.user_totp_reset"
  ) {
    return "warning";
  }
  if (
    eventType === "operator.user_verified" ||
    eventType === "operator.user_unsuspended"
  ) {
    return "success";
  }
  return "accent";
}

export function OperatorAuditConsole({
  initialData,
}: OperatorAuditConsoleProps) {
  const [events, setEvents] = useState<readonly OperatorAuditLogEntry[]>(
    initialData.events,
  );
  const [total, setTotal] = useState(initialData.total);
  const [limit, setLimit] = useState(initialData.limit);
  const [offset, setOffset] = useState(initialData.offset);
  const [eventTypeFilter, setEventTypeFilter] = useState("all");
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [verifyResult, setVerifyResult] =
    useState<GovernanceAuditVerifyResult | null>(null);
  const router = useRouter();
  const toast = useToast();
  const fetchSeqRef = useRef(0);

  async function fetchAudit(nextEventType: string, nextOffset: number) {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      const qs = new URLSearchParams({
        event_type: nextEventType,
        limit: String(limit),
        offset: String(nextOffset),
      });
      const res = await fetch(`/api/operator/audit?${qs.toString()}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        events?: OperatorAuditLogEntry[];
        total?: number;
        limit?: number;
        offset?: number;
        error?: string;
      } | null;
      if (seq !== fetchSeqRef.current) return;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/audit")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok || !payload.events) {
        throw new Error(payload?.error ?? "Unable to load audit log.");
      }

      setEvents(payload.events);
      setTotal(payload.total ?? payload.events.length);
      setLimit(payload.limit ?? limit);
      setOffset(payload.offset ?? nextOffset);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to load audit events.",
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }

  async function handleFilterChange(nextType: string) {
    setEventTypeFilter(nextType);
    await fetchAudit(nextType, 0);
  }

  async function handleVerifyChain() {
    setVerifyingChain(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/operator/audit/verify", {
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as
        | (GovernanceAuditVerifyResult & { ok?: boolean; error?: string })
        | null;
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error ?? "Unable to verify governance hash chain.",
        );
      }

      setVerifyResult(payload);
      toast.success(
        payload.valid ? "Governance chain verified" : "Chain integrity issue detected",
        `Checked ${payload.events_checked} event(s) across ${payload.chains_checked} chain(s).`,
      );
      await fetchAudit(eventTypeFilter, offset);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Hash chain verification failed.",
      );
    } finally {
      setVerifyingChain(false);
    }
  }

  function exportHref(format: "json" | "csv"): string {
    const qs = new URLSearchParams({
      format,
      event_type: eventTypeFilter,
      limit: "5000",
    });
    return `/api/operator/audit/export?${qs.toString()}`;
  }

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + events.length, total);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <SectionHeader
          as="h1"
          eyebrow="Gateward Sentinel"
          title="Operator Audit Log"
          description="Immutable SHA-256 chained governance records for every operator action, site settings update, takedown, and account intervention."
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            loading={verifyingChain}
            disabled={verifyingChain || loading}
            leftIcon={
              !verifyingChain ? <ShieldIcon className="h-3.5 w-3.5" /> : undefined
            }
            onClick={() => void handleVerifyChain()}
          >
            Verify Hash Chain
          </Button>
          <a
            href={exportHref("json")}
            download
            className={buttonStyles({ variant: "outline", size: "sm" })}
          >
            <DownloadIcon className="h-3.5 w-3.5" />
            Export JSON
          </a>
          <a
            href={exportHref("csv")}
            download
            className={buttonStyles({ variant: "outline", size: "sm" })}
          >
            <DownloadIcon className="h-3.5 w-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      {verifyResult && (
        <AlertBanner
          variant={verifyResult.valid ? "success" : "danger"}
          title={
            verifyResult.valid
              ? "SHA-256 governance hash chain integrity verified"
              : "Governance hash chain mismatch detected"
          }
        >
          <p>
            Verified {verifyResult.events_checked} event(s) across{" "}
            {verifyResult.chains_checked} chain(s) at{" "}
            {formatShortTimestamp(verifyResult.verified_at)}.
          </p>
          {verifyResult.broken_chains.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 font-mono text-xs">
              {verifyResult.broken_chains.map((broken) => (
                <li key={`${broken.scope_type}:${broken.scope_id}:${broken.broken_at_seq}`}>
                  {broken.scope_type}:{broken.scope_id} seq #{broken.broken_at_seq}{" "}
                  ({broken.event_id}) — {broken.reason}
                </li>
              ))}
            </ul>
          )}
        </AlertBanner>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle>Operator governance trail</CardTitle>
            <CardDescription>
              All entries store only operator/target IDs, event types, metadata,
              and salted IP hash prefixes.
            </CardDescription>
          </div>
          <div className="flex items-end gap-2">
            <Select
              id="operator-audit-filter"
              label="Event type"
              value={eventTypeFilter}
              onChange={(e) => void handleFilterChange(e.target.value)}
            >
              <option value="all">All operator events</option>
              {OPERATOR_EVENT_OPTIONS.map((evt) => (
                <option key={evt} value={evt}>
                  {evt}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={loading}
              onClick={() => void fetchAudit(eventTypeFilter, offset)}
            >
              Refresh
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {errorBanner && (
            <AlertBanner variant="danger" title="Audit log error">
              <p>{errorBanner}</p>
            </AlertBanner>
          )}

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-left text-xs">
              <thead className="bg-elevated/60 text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Seq</th>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Event</th>
                  <th className="px-4 py-3 font-medium">Operator</th>
                  <th className="px-4 py-3 font-medium">Target ID</th>
                  <th className="px-4 py-3 font-medium">IP hash</th>
                  <th className="px-4 py-3 font-medium">Metadata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {events.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-sm text-muted"
                    >
                      No operator audit events recorded for this filter.
                    </td>
                  </tr>
                ) : (
                  events.map((entry) => (
                    <tr key={entry.id} className="align-top">
                      <td className="px-4 py-3 font-mono text-muted">
                        #{entry.seq}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-fg-secondary">
                        {formatShortTimestamp(entry.created_at)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge variant={badgeVariantForEvent(entry.event_type)}>
                          {entry.event_type}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-fg">
                          {entry.actor_email ?? "Deleted or system"}
                        </p>
                        {entry.actor_user_id && (
                          <p className="mt-0.5 font-mono text-muted">
                            {entry.actor_user_id}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-muted">
                        {entry.target_id ?? "—"}
                      </td>
                      <td className="px-4 py-3 font-mono text-muted">
                        {entry.ip_hash_prefix}
                      </td>
                      <td className="px-4 py-3">
                        <details className="max-w-md">
                          <summary className="cursor-pointer font-medium text-accent hover:underline">
                            Inspect JSON
                          </summary>
                          <pre className="mt-2 overflow-x-auto rounded-lg border border-border bg-elevated/60 p-2 font-mono text-xs text-fg-secondary">
                            {JSON.stringify(entry.metadata, null, 2)}
                          </pre>
                        </details>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-muted">
            <span>
              Showing {pageStart}–{pageEnd} of {total} events
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || offset <= 0}
                onClick={() =>
                  void fetchAudit(eventTypeFilter, Math.max(0, offset - limit))
                }
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || offset + limit >= total}
                onClick={() => void fetchAudit(eventTypeFilter, offset + limit)}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
