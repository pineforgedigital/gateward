import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  AUDIT_GENESIS_HASH,
  type AuditEventType,
  computeAuditEventHash,
} from "@/lib/audit/chain";

export interface InsertAuditEventParams {
  readonly transferId: string;
  readonly actorUserId?: string | null;
  readonly eventType: AuditEventType;
  readonly ipHash: string;
}

export interface InsertedAuditEvent {
  readonly id: string;
  readonly seq: number;
  readonly eventHash: string;
}

/**
 * Appends a hash-chained audit event inside the caller's active transaction.
 * Uses `pg_advisory_xact_lock` keyed on `chain_user_id` so concurrent events for
 * the same user chain serialize strictly without forks.
 */
export async function insertAuditEvent(
  client: PoolClient,
  params: InsertAuditEventParams,
): Promise<InsertedAuditEvent> {
  const ownerRes = await client.query<{ chain_user_id: string | null }>(
    `SELECT COALESCE(sender_id, recipient_id) AS chain_user_id
     FROM transfers
     WHERE id = $1
     LIMIT 1`,
    [params.transferId],
  );
  const chainUserId = ownerRes.rows[0]?.chain_user_id ?? null;

  await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
    `audit_chain:${chainUserId ?? "__system__"}`,
  ]);

  const prevRes =
    chainUserId === null
      ? await client.query<{ event_hash: string }>(
          `SELECT event_hash
           FROM audit_events
           WHERE chain_user_id IS NULL
           ORDER BY seq DESC
           LIMIT 1`,
        )
      : await client.query<{ event_hash: string }>(
          `SELECT event_hash
           FROM audit_events
           WHERE chain_user_id = $1
           ORDER BY seq DESC
           LIMIT 1`,
          [chainUserId],
        );

  const prevEventHash = prevRes.rows[0]?.event_hash ?? AUDIT_GENESIS_HASH;

  const seqRes = await client.query<{ seq: string }>(
    `SELECT nextval(pg_get_serial_sequence('audit_events', 'seq'))::text AS seq`,
  );
  const seqRaw = seqRes.rows[0]?.seq;
  const seq = Number.parseInt(seqRaw ?? "", 10);
  if (!Number.isSafeInteger(seq) || seq < 1) {
    throw new Error("Failed to allocate audit event sequence number.");
  }

  const id = randomUUID();
  const createdAtIso = new Date(Date.now()).toISOString();
  const ipHashPrefix = params.ipHash.slice(0, 12);
  const actorUserId = params.actorUserId ?? null;

  const eventHash = await computeAuditEventHash({
    seq,
    id,
    transferId: params.transferId,
    actorUserId,
    eventType: params.eventType,
    ipHashPrefix,
    createdAt: createdAtIso,
    prevEventHash,
  });

  await client.query(
    `INSERT INTO audit_events (
       id,
       seq,
       chain_user_id,
       transfer_id,
       actor_user_id,
       event_type,
       ip_hash,
       prev_event_hash,
       event_hash,
       created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)`,
    [
      id,
      seq,
      chainUserId,
      params.transferId,
      actorUserId,
      params.eventType,
      params.ipHash,
      prevEventHash,
      eventHash,
      createdAtIso,
    ],
  );

  return { id, seq, eventHash };
}
