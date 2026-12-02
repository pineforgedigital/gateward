import {
  computeGovernanceEventHash,
  GOVERNANCE_GENESIS_HASH,
  type GovernanceAuditEntry,
  type GovernanceScopeType,
} from "@/lib/audit/governance";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";

export interface BrokenGovernanceChainEntry {
  readonly scope_type: GovernanceScopeType;
  readonly scope_id: string;
  readonly broken_at_seq: number;
  readonly event_id: string;
  readonly reason: string;
}

export interface GovernanceAuditVerifyResult {
  readonly valid: boolean;
  readonly chains_checked: number;
  readonly events_checked: number;
  readonly broken_chains: readonly BrokenGovernanceChainEntry[];
  readonly verified_at: string;
}

/**
 * Verifies SHA-256 hash links and canonical event digests across all grouped `(scopeType, scopeId)` chains.
 */
export async function verifyGroupedGovernanceAuditRows(
  entries: readonly GovernanceAuditEntry[],
): Promise<Omit<GovernanceAuditVerifyResult, "verified_at">> {
  const chains = new Map<string, GovernanceAuditEntry[]>();
  for (const entry of entries) {
    const key = `${entry.scopeType}:${entry.scopeId}`;
    const list = chains.get(key);
    if (list) {
      list.push(entry);
    } else {
      chains.set(key, [entry]);
    }
  }

  const brokenChains: BrokenGovernanceChainEntry[] = [];

  for (const chainEntries of chains.values()) {
    chainEntries.sort((a, b) => a.seq - b.seq);
    let expectedPrev = GOVERNANCE_GENESIS_HASH;

    for (const entry of chainEntries) {
      if (entry.prevEventHash !== expectedPrev) {
        brokenChains.push({
          scope_type: entry.scopeType,
          scope_id: entry.scopeId,
          broken_at_seq: entry.seq,
          event_id: entry.id,
          reason: `prev_event_hash mismatch at seq #${entry.seq}`,
        });
        break;
      }

      const expectedHash = await computeGovernanceEventHash(entry);
      let hashValid = entry.eventHash === expectedHash;

      // Users deleted via account deletion / operator purge trigger `ON DELETE SET NULL` on
      // `actor_user_id`; verify whether the intact digest commits `actorUserId === scopeId`.
      if (!hashValid && entry.actorUserId === null && entry.scopeType === "user") {
        const deletedActorHash = await computeGovernanceEventHash({
          ...entry,
          actorUserId: entry.scopeId,
        });
        hashValid = entry.eventHash === deletedActorHash;
      }

      if (!hashValid) {
        brokenChains.push({
          scope_type: entry.scopeType,
          scope_id: entry.scopeId,
          broken_at_seq: entry.seq,
          event_id: entry.id,
          reason: `SHA-256 event_hash mismatch at seq #${entry.seq}`,
        });
        break;
      }

      expectedPrev = entry.eventHash;
    }
  }

  return {
    valid: brokenChains.length === 0,
    chains_checked: chains.size,
    events_checked: entries.length,
    broken_chains: brokenChains,
  };
}

export async function verifyAllGovernanceAuditChains(params: {
  operatorUserId: string;
  ipHash: string;
}): Promise<GovernanceAuditVerifyResult> {
  const res = await query<{
    id: string;
    seq: string;
    scope_type: string;
    scope_id: string;
    actor_user_id: string | null;
    event_type: string;
    target_id: string | null;
    metadata_json: Record<string, unknown>;
    ip_hash: string;
    prev_event_hash: string;
    event_hash: string;
    created_at: Date;
  }>(
    `SELECT
       id,
       seq::text AS seq,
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
     FROM governance_audit_events
     ORDER BY scope_type ASC, scope_id ASC, seq ASC`,
  );

  const entries: GovernanceAuditEntry[] = res.rows.map((row) => ({
    seq: Number(row.seq),
    id: row.id,
    scopeType: row.scope_type === "org" ? "org" : "user",
    scopeId: row.scope_id,
    actorUserId: row.actor_user_id,
    eventType: row.event_type,
    targetId: row.target_id,
    metadata: row.metadata_json ?? {},
    ipHashPrefix: row.ip_hash.slice(0, 12),
    createdAt: row.created_at.toISOString(),
    prevEventHash: row.prev_event_hash,
    eventHash: row.event_hash,
  }));

  const verification = await verifyGroupedGovernanceAuditRows(entries);
  const verifiedAt = new Date().toISOString();

  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.audit_verified",
      targetId: "governance_audit_events",
      metadata: {
        valid: verification.valid,
        chains_checked: verification.chains_checked,
        events_checked: verification.events_checked,
        broken_chain_count: verification.broken_chains.length,
      },
      ipHash: params.ipHash,
    });
  });

  return {
    ...verification,
    verified_at: verifiedAt,
  };
}

export function neutralizeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? "" : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replaceAll('"', '""')}"`;
}

export interface OperatorAuditExportItem {
  readonly id: string;
  readonly seq: number;
  readonly scope_type: string;
  readonly scope_id: string;
  readonly event_type: string;
  readonly actor_user_id: string | null;
  readonly actor_email: string | null;
  readonly target_id: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly ip_hash_prefix: string;
  readonly prev_event_hash: string;
  readonly event_hash: string;
  readonly created_at: string;
}

export function formatOperatorAuditCsv(
  events: readonly OperatorAuditExportItem[],
): string {
  const header = [
    "seq",
    "id",
    "created_at",
    "scope_type",
    "scope_id",
    "event_type",
    "actor_user_id",
    "actor_email",
    "target_id",
    "ip_hash_prefix",
    "metadata_json",
    "prev_event_hash",
    "event_hash",
  ].join(",");

  const rows = events.map((e) =>
    [
      neutralizeCsvCell(e.seq),
      neutralizeCsvCell(e.id),
      neutralizeCsvCell(e.created_at),
      neutralizeCsvCell(e.scope_type),
      neutralizeCsvCell(e.scope_id),
      neutralizeCsvCell(e.event_type),
      neutralizeCsvCell(e.actor_user_id),
      neutralizeCsvCell(e.actor_email),
      neutralizeCsvCell(e.target_id),
      neutralizeCsvCell(e.ip_hash_prefix),
      neutralizeCsvCell(JSON.stringify(e.metadata)),
      neutralizeCsvCell(e.prev_event_hash),
      neutralizeCsvCell(e.event_hash),
    ].join(","),
  );

  return [header, ...rows].join("\r\n");
}

export async function exportOperatorAuditEvents(params: {
  format: "json" | "csv";
  eventType?: string;
  limit?: number;
  operatorUserId: string;
  ipHash: string;
}): Promise<{
  readonly contentType: string;
  readonly filename: string;
  readonly body: string;
  readonly count: number;
}> {
  const rawType = params.eventType?.trim() ?? "all";
  const hasTypeFilter = rawType !== "" && rawType !== "all";
  const boundedLimit = Math.min(5000, Math.max(1, params.limit ?? 1000));

  const values: unknown[] = hasTypeFilter
    ? [rawType, boundedLimit]
    : [boundedLimit];
  const filterSql = hasTypeFilter
    ? `WHERE g.event_type = $1`
    : `WHERE g.event_type LIKE 'operator.%'`;
  const limitParam = hasTypeFilter ? "$2" : "$1";

  const res = await query<{
    id: string;
    seq: string;
    scope_type: string;
    scope_id: string;
    actor_user_id: string | null;
    actor_email: string | null;
    event_type: string;
    target_id: string | null;
    metadata_json: Record<string, unknown>;
    ip_hash: string;
    prev_event_hash: string;
    event_hash: string;
    created_at: Date;
  }>(
    `SELECT
       g.id,
       g.seq::text AS seq,
       g.scope_type,
       g.scope_id,
       g.actor_user_id,
       u.email AS actor_email,
       g.event_type,
       g.target_id,
       g.metadata_json,
       g.ip_hash,
       g.prev_event_hash,
       g.event_hash,
       g.created_at
     FROM governance_audit_events g
     LEFT JOIN users u ON u.id = g.actor_user_id
     ${filterSql}
     ORDER BY g.seq DESC
     LIMIT ${limitParam}`,
    values,
  );

  const items: OperatorAuditExportItem[] = res.rows.map((row) => ({
    id: row.id,
    seq: Number(row.seq),
    scope_type: row.scope_type,
    scope_id: row.scope_id,
    event_type: row.event_type,
    actor_user_id: row.actor_user_id,
    actor_email: row.actor_email,
    target_id: row.target_id,
    metadata: row.metadata_json ?? {},
    ip_hash_prefix: row.ip_hash.slice(0, 12),
    prev_event_hash: row.prev_event_hash,
    event_hash: row.event_hash,
    created_at: row.created_at.toISOString(),
  }));

  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.audit_exported",
      targetId: hasTypeFilter ? rawType : "all",
      metadata: {
        format: params.format,
        event_type: hasTypeFilter ? rawType : "all",
        exported_count: items.length,
      },
      ipHash: params.ipHash,
    });
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  if (params.format === "csv") {
    return {
      contentType: "text/csv; charset=utf-8",
      filename: `gateward-operator-audit-${dateStamp}.csv`,
      body: formatOperatorAuditCsv(items),
      count: items.length,
    };
  }

  return {
    contentType: "application/json; charset=utf-8",
    filename: `gateward-operator-audit-${dateStamp}.json`,
    body: JSON.stringify(
      {
        exported_at: new Date().toISOString(),
        event_type_filter: hasTypeFilter ? rawType : "all",
        count: items.length,
        events: items,
      },
      null,
      2,
    ),
    count: items.length,
  };
}
