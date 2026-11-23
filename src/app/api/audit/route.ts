import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface AuditRow {
  id: string;
  transfer_id: string | null;
  event_type: string;
  ip_hash: string;
  created_at: Date;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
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

  return jsonNoStore({
    events: result.rows.map((row) => ({
      id: row.id,
      transfer_id: row.transfer_id,
      event_type: row.event_type,
      ip_hash_prefix: row.ip_hash.slice(0, 12),
      created_at: row.created_at.toISOString(),
    })),
  });
}
