import {
  AuditLogConsole,
  type SerializedAuditEvent,
} from "@/components/audit/AuditLogConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface AuditPageRow {
  seq: string;
  id: string;
  chain_user_id: string | null;
  transfer_id: string | null;
  actor_user_id: string | null;
  event_type: string;
  ip_hash: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: Date;
  sender_id: string | null;
  recipient_id: string | null;
  encrypted_sender_label: Buffer | null;
}

export default async function AuditLogPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const result = await query<AuditPageRow>(
    `SELECT
       ae.seq::text AS seq,
       ae.id,
       ae.chain_user_id,
       ae.transfer_id,
       ae.actor_user_id,
       ae.event_type,
       ae.ip_hash,
       ae.prev_event_hash,
       ae.event_hash,
       ae.created_at,
       t.sender_id,
       t.recipient_id,
       t.encrypted_sender_label
     FROM audit_events ae
     JOIN transfers t ON t.id = ae.transfer_id
     WHERE t.sender_id = $1
        OR t.recipient_id = $1
     ORDER BY ae.seq DESC
     LIMIT 200`,
    [session.user.id],
  );

  const encryptedTransferLabels: Record<string, string> = {};
  const initialEvents: SerializedAuditEvent[] = result.rows.map((row) => {
    const isLabelOwner =
      row.sender_id === session.user.id ||
      (row.sender_id === null && row.recipient_id === session.user.id);

    if (
      isLabelOwner &&
      row.transfer_id &&
      row.encrypted_sender_label &&
      !encryptedTransferLabels[row.transfer_id]
    ) {
      encryptedTransferLabels[row.transfer_id] = encodeBase64Url(
        new Uint8Array(row.encrypted_sender_label),
      );
    }

    return {
      seq: Number.parseInt(row.seq, 10),
      id: row.id,
      chain_user_id: row.chain_user_id,
      is_own_chain: row.chain_user_id === session.user.id,
      transfer_id: row.transfer_id,
      actor_user_id: row.actor_user_id,
      event_type: row.event_type,
      ip_hash_prefix: row.ip_hash.slice(0, 12),
      prev_event_hash: row.prev_event_hash,
      event_hash: row.event_hash,
      created_at: row.created_at.toISOString(),
    };
  });

  return (
    <AuditLogConsole
      initialEvents={initialEvents}
      currentUserId={session.user.id}
      planTier={session.user.planTier}
      encryptedTransferLabels={encryptedTransferLabels}
    />
  );
}
