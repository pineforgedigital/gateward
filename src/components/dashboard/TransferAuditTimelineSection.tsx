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

const AUDIT_EVENT_LABELS: Record<string, string> = {
  transfer_created: "Transfer created",
  transfer_uploaded: "Encrypted upload completed",
  transfer_viewed: "Transfer viewed",
  transfer_downloaded: "Encrypted payload downloaded",
  transfer_burned: "Transfer burned",
  transfer_expired: "Transfer expired",
  transfer_purged: "Encrypted files purged",
  split_key_email_sent: "Verification email sent",
  split_key_otp_sent: "Verification code sent",
  split_key_otp_verified: "Email code verified",
  pin_failed: "Incorrect passcode attempt",
  pin_locked: "Locked after too many passcode attempts",
  attestation_signed: "Sign-off receipt recorded",
  quorum_approved: "Team approval recorded",
  transfer_settings_updated: "Transfer settings updated",
};

function formatAuditEventType(eventType: string): string {
  const mapped = AUDIT_EVENT_LABELS[eventType];
  if (mapped) return mapped;
  const spaced = eventType.replaceAll("_", " ").trim();
  if (!spaced) return "Activity event";
  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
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
        <p className="rounded-lg border border-border bg-canvas p-4 text-xs text-muted">
          Loading transfer lifecycle events...
        </p>
      ) : auditError ? (
        <AlertBanner variant="danger">{auditError}</AlertBanner>
      ) : auditEvents.length === 0 ? (
        <p className="rounded-lg border border-border bg-canvas p-4 text-xs text-muted">
          No audit events recorded for this transfer yet.
        </p>
      ) : (
        <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {auditEvents.map((ev) => (
            <li
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs transition-colors hover:bg-canvas/70"
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono tabular-nums text-muted">
                    #{ev.seq}
                  </span>
                  <span className="font-semibold text-fg">
                    {formatAuditEventType(ev.event_type)}
                  </span>
                  <Badge variant="neutral" size="sm">
                    {ev.is_own_chain ? "My Chain" : "Peer Chain"}
                  </Badge>
                </div>
                <p className="font-mono text-[11px] text-muted">
                  IP {ev.ip_hash_prefix}… · SHA-256{" "}
                  {ev.event_hash.slice(0, 12)}…
                </p>
              </div>
              <span className="text-[11px] tabular-nums text-muted">
                {new Date(ev.created_at).toLocaleString()}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
