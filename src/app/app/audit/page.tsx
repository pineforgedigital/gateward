import {
  AuditLogConsole,
  type AuditOrgOption,
  type ReceiptResourceItem,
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

interface TransferReceiptRow {
  id: string;
  direction: string;
  delivery_mode: string;
  status: string;
  created_at: Date;
  attested: boolean;
}

interface RoomReceiptRow {
  id: string;
  status: string;
  created_at: Date;
}

export default async function AuditLogPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const [result, orgsRes, transfersRes, roomsRes] = await Promise.all([
    query<AuditPageRow>(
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
    ),
    query<AuditOrgOption>(
      `SELECT o.id, o.name
       FROM organizations o
       JOIN organization_members om ON om.organization_id = o.id
       WHERE om.user_id = $1
         AND om.status = 'active'
       ORDER BY o.name ASC`,
      [session.user.id],
    ),
    query<TransferReceiptRow>(
      `SELECT
         t.id,
         t.direction,
         t.delivery_mode,
         t.status,
         t.created_at,
         EXISTS (
           SELECT 1
           FROM transfer_attestations tat
           WHERE tat.transfer_id = t.id
         ) AS attested
       FROM transfers t
       WHERE t.sender_id = $1
          OR t.recipient_id = $1
       ORDER BY t.created_at DESC
       LIMIT 25`,
      [session.user.id],
    ),
    query<RoomReceiptRow>(
      `SELECT er.id, er.status, er.created_at
       FROM exchange_rooms er
       WHERE er.creator_user_id = $1
          OR er.organization_id IN (
            SELECT organization_id
            FROM organization_members
            WHERE user_id = $1
              AND status = 'active'
          )
       ORDER BY er.created_at DESC
       LIMIT 25`,
      [session.user.id],
    ),
  ]);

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

  const receiptResources: ReceiptResourceItem[] = [
    ...transfersRes.rows.map((t) => {
      const modeLabel =
        t.direction === "outbound_link" ? t.delivery_mode : t.direction;
      return {
        kind: "transfer" as const,
        id: t.id,
        subtitle: `Transfer (${modeLabel}) · ${t.status}`,
        createdAt: t.created_at.toISOString(),
      };
    }),
    ...transfersRes.rows
      .filter((t) => t.attested)
      .map((t) => {
        const modeLabel =
          t.direction === "outbound_link" ? t.delivery_mode : t.direction;
        return {
          kind: "attestation" as const,
          id: t.id,
          subtitle: `Sign-Off Receipt (${modeLabel}) · gateward-attestation-v1`,
          createdAt: t.created_at.toISOString(),
        };
      }),
    ...roomsRes.rows.map((r) => ({
      kind: "room" as const,
      id: r.id,
      subtitle: `Client Room · ${r.status}`,
      createdAt: r.created_at.toISOString(),
    })),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return (
    <AuditLogConsole
      initialEvents={initialEvents}
      currentUserId={session.user.id}
      planTier={session.user.planTier}
      encryptedTransferLabels={encryptedTransferLabels}
      organizations={orgsRes.rows}
      receiptResources={receiptResources}
    />
  );
}
