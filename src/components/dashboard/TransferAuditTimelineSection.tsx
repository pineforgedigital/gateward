"use client";

import type { TransferAuditEvent } from "@/components/dashboard/useTransferDetail";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  DownloadIcon,
} from "@/components/ui";

interface TransferAuditTimelineSectionProps {
  transferId: string;
  auditEvents: readonly TransferAuditEvent[];
  isLoadingAudit: boolean;
  auditError: string | null;
  onRefresh: () => void;
}

export function TransferAuditTimelineSection({
  transferId,
  auditEvents,
  isLoadingAudit,
  auditError,
  onRefresh,
}: TransferAuditTimelineSectionProps) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted">Activity log</p>
        <div className="flex items-center gap-2">
          <a
            href={`/api/transfers/${transferId}/receipt`}
            download={`gateward-receipt-${transferId}.json`}
            className={buttonStyles({ variant: "outline", size: "sm" })}
          >
            <DownloadIcon className="h-3.5 w-3.5" />
            <span>Verified deletion certificate</span>
          </a>
          <Button type="button" variant="ghost" size="sm" onClick={onRefresh}>
            Refresh
          </Button>
        </div>
      </div>

      {isLoadingAudit ? (
        <p className="rounded border border-border bg-surface-subtle p-4 font-mono text-xs text-muted">
          Loading transfer lifecycle events...
        </p>
      ) : auditError ? (
        <AlertBanner variant="danger">{auditError}</AlertBanner>
      ) : auditEvents.length === 0 ? (
        <p className="rounded border border-border bg-surface-subtle p-4 font-mono text-xs text-muted">
          No audit events recorded for this transfer yet.
        </p>
      ) : (
        <ol className="space-y-2">
          {auditEvents.map((ev) => (
            <li
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-surface-subtle px-3 py-2.5 font-mono text-xs"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-muted">#{ev.seq}</span>
                  <span className="font-semibold text-fg uppercase">
                    {ev.event_type}
                  </span>
                  <Badge variant="neutral" size="sm">
                    {ev.is_own_chain ? "My Chain" : "Peer Chain"}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted">
                  IP {ev.ip_hash_prefix}… · SHA-256{" "}
                  {ev.event_hash.slice(0, 12)}…
                </p>
              </div>
              <span className="text-[11px] text-muted">
                {new Date(ev.created_at).toLocaleString()}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
