import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  computeGovernanceEventHash,
  GOVERNANCE_GENESIS_HASH,
  type GovernanceEventType,
  type GovernanceScopeType,
} from "@/lib/audit/governance";

export interface InsertGovernanceAuditParams {
  readonly scopeType: GovernanceScopeType;
  readonly scopeId: string;
  readonly actorUserId?: string | null;
  readonly eventType: GovernanceEventType;
  readonly targetId?: string | null;
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>>;
  readonly ipHash: string;
}

export interface InsertedGovernanceAuditEvent {
  readonly id: string;
  readonly seq: number;
  readonly eventHash: string;
}

/**
 * Appends a hash-chained governance event inside the caller's active transaction.
 * Serializes concurrent inserts per `(scope_type, scope_id)` using `pg_advisory_xact_lock`.
 */
export async function insertGovernanceAuditEvent(
  client: PoolClient,
  params: InsertGovernanceAuditParams,
): Promise<InsertedGovernanceAuditEvent> {
  const {
    scopeType,
    scopeId,
    actorUserId = null,
    eventType,
    targetId = null,
    metadata = {},
    ipHash,
  } = params;

  await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
    `gov_audit:${scopeType}:${scopeId}`,
  ]);

  const prevRes = await client.query<{ event_hash: string }>(
    `SELECT event_hash
     FROM governance_audit_events
     WHERE scope_type = $1
       AND scope_id = $2
     ORDER BY seq DESC
     LIMIT 1`,
    [scopeType, scopeId],
  );

  const prevEventHash = prevRes.rows[0]?.event_hash ?? GOVERNANCE_GENESIS_HASH;

  const seqRes = await client.query<{ seq: string }>(
    `SELECT nextval(pg_get_serial_sequence('governance_audit_events', 'seq'))::text AS seq`,
  );
  const seqRaw = seqRes.rows[0]?.seq;
  const seq = Number.parseInt(seqRaw ?? "", 10);
  if (!Number.isSafeInteger(seq) || seq < 1) {
    throw new Error("Failed to allocate governance audit sequence number.");
  }

  const id = randomUUID();
  const createdAtIso = new Date(Date.now()).toISOString();
  const ipHashPrefix = ipHash.slice(0, 12);

  const eventHash = await computeGovernanceEventHash({
    seq,
    id,
    scopeType,
    scopeId,
    actorUserId,
    eventType,
    targetId,
    metadata,
    ipHashPrefix,
    createdAt: createdAtIso,
    prevEventHash,
  });

  await client.query(
    `INSERT INTO governance_audit_events (
       id,
       seq,
       scope_type,
       scope_id,
       actor_user_id,
       event_type,
       target_id,
       metadata_json,
       ip_hash,
       prev_event_hash,
       event_hash,
       created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12::timestamptz)`,
    [
      id,
      seq,
      scopeType,
      scopeId,
      actorUserId,
      eventType,
      targetId,
      JSON.stringify(metadata),
      ipHash,
      prevEventHash,
      eventHash,
      createdAtIso,
    ],
  );

  return { id, seq, eventHash };
}
