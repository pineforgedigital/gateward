import Link from "next/link";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface AuditRow {
  id: string;
  transfer_id: string | null;
  event_type: string;
  ip_hash: string;
  created_at: Date;
}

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

export default async function AuditLogPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const result = await query<AuditRow>(
    `SELECT
       ae.id,
       ae.transfer_id,
       ae.event_type,
       ae.ip_hash,
       ae.created_at
     FROM audit_events ae
     JOIN transfers t ON t.id = ae.transfer_id
     WHERE t.sender_id = $1
        OR t.recipient_id = $1
     ORDER BY ae.created_at DESC
     LIMIT 200`,
    [session.user.id],
  );

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-border bg-surface p-6">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Tamper-Evident Trail
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          Audit Log
        </h1>
        <p className="mt-1 text-xs text-zinc-400">
          Chronological lifecycle events for your transfers. Only salted
          HMAC-SHA-256 IP hash prefixes are recorded—raw IP addresses are never
          stored.
        </p>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-surface">
        {result.rows.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-mono text-sm text-zinc-300">
              No audit events recorded yet.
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
                  <th className="px-5 py-3">Timestamp (UTC)</th>
                  <th className="px-5 py-3">Event</th>
                  <th className="px-5 py-3">Transfer ID</th>
                  <th className="px-5 py-3">Salted IP Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {result.rows.map((row) => (
                  <tr key={row.id} className="hover:bg-elevated/40">
                    <td className="px-5 py-3 font-mono whitespace-nowrap text-zinc-300">
                      {row.created_at.toISOString()}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      <EventBadge eventType={row.event_type} />
                    </td>
                    <td className="px-5 py-3 font-mono text-zinc-200">
                      {row.transfer_id ?? "—"}
                    </td>
                    <td className="px-5 py-3 font-mono text-muted">
                      {row.ip_hash.slice(0, 12)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
