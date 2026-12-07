import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  type ReaperSweepSummary,
  runReaperSweep,
  runWebhookDispatchBatch,
  type WebhookDispatchSummary,
} from "@/lib/jobs/handlers";
import { sanitizeDeadLetterPayload } from "@/lib/jobs/worker";
import {
  executeOperatorTakedown,
  OperatorActionError,
  type OperatorTakedownResult,
} from "@/lib/operator/service";
import type {
  OperatorJobStatusFilter,
  OperatorResourceKind,
  OperatorResourceStatusFilter,
} from "@/lib/operator/validation";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_EXTENSION_WINDOW_MS = 30 * 86_400_000;

export interface OperatorResourceSummary {
  readonly id: string;
  readonly kind: OperatorResourceKind;
  readonly status: string;
  readonly owner_email: string | null;
  readonly organization_name: string | null;
  readonly total_size_bytes: number;
  readonly item_count: number;
  readonly has_byos_storage: boolean;
  readonly storage_purged_at: string | null;
  readonly open_report_count: number;
  readonly expires_at: string;
  readonly created_at: string;
}

export interface OperatorResourcesListResult {
  readonly kind: OperatorResourceKind;
  readonly resources: readonly OperatorResourceSummary[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

interface ResourceQueryRow {
  id: string;
  status: string;
  owner_email: string | null;
  organization_name: string | null;
  total_size_bytes: string;
  item_count: number;
  has_byos_storage: boolean;
  storage_purged_at: Date | null;
  open_report_count: number;
  expires_at: Date;
  created_at: Date;
  total_count: number;
}

export async function listOperatorResources(params: {
  kind: OperatorResourceKind;
  status?: OperatorResourceStatusFilter;
  q?: string;
  unpurgedOnly?: boolean;
  limit?: number;
  offset?: number;
}): Promise<OperatorResourcesListResult> {
  const kind = params.kind;
  const status = params.status ?? "all";
  const q = params.q?.trim() ?? "";
  const unpurgedOnly = Boolean(params.unpurgedOnly);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const offset = Math.max(0, params.offset ?? 0);

  const values: unknown[] = [];
  const clauses: string[] = [];

  if (kind === "transfer") {
    if (status !== "all") {
      values.push(status);
      clauses.push(`t.status = $${values.length}`);
    }
    if (unpurgedOnly) {
      clauses.push(`t.storage_purged_at IS NULL`);
    }
    if (q.length > 0) {
      if (UUID_REGEX.test(q)) {
        values.push(q);
        clauses.push(`(t.id = $${values.length}::uuid OR t.dropbox_id = $${values.length}::uuid)`);
      } else {
        values.push(`%${q}%`);
        clauses.push(`u.email ILIKE $${values.length}`);
      }
    }

    const whereSql =
      clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    values.push(limit, offset);
    const limitIdx = values.length - 1;
    const offsetIdx = values.length;

    const res = await query<ResourceQueryRow>(
      `WITH page AS (
         SELECT
           t.id,
           t.status,
           u.email AS owner_email,
           o.name AS organization_name,
           t.total_size_bytes::text AS total_size_bytes,
           t.chunk_count::int AS item_count,
           (t.storage_org_id IS NOT NULL) AS has_byos_storage,
           t.storage_purged_at,
           t.expires_at,
           t.created_at,
           COUNT(*) OVER()::int AS total_count
         FROM transfers t
         LEFT JOIN dropboxes d ON d.id = t.dropbox_id
         LEFT JOIN users u ON u.id = COALESCE(t.sender_id, d.owner_id, t.recipient_id)
         LEFT JOIN organizations o ON o.id = COALESCE(d.organization_id, t.storage_org_id)
         ${whereSql}
         ORDER BY t.created_at DESC
         LIMIT $${limitIdx}
         OFFSET $${offsetIdx}
       )
       SELECT
         p.id,
         p.status,
         p.owner_email,
         p.organization_name,
         p.total_size_bytes,
         p.item_count,
         p.has_byos_storage,
         p.storage_purged_at,
         (
           SELECT COUNT(*)::int
           FROM abuse_reports ar
           WHERE ar.target_kind = 'transfer'
             AND ar.target_id = p.id
             AND ar.status = 'open'
         ) AS open_report_count,
         p.expires_at,
         p.created_at,
         p.total_count
       FROM page p
       ORDER BY p.created_at DESC`,
      values,
    );

    return {
      kind,
      resources: res.rows.map((row) => ({
        id: row.id,
        kind: "transfer",
        status: row.status,
        owner_email: row.owner_email,
        organization_name: row.organization_name,
        total_size_bytes: Number(row.total_size_bytes) || 0,
        item_count: row.item_count,
        has_byos_storage: row.has_byos_storage,
        storage_purged_at: row.storage_purged_at
          ? row.storage_purged_at.toISOString()
          : null,
        open_report_count: row.open_report_count,
        expires_at: row.expires_at.toISOString(),
        created_at: row.created_at.toISOString(),
      })),
      total: res.rows[0]?.total_count ?? 0,
      limit,
      offset,
    };
  }

  if (kind === "dropbox") {
    if (status !== "all") {
      values.push(status);
      clauses.push(`d.status = $${values.length}`);
    }
    if (unpurgedOnly) {
      clauses.push(
        `EXISTS (SELECT 1 FROM transfers t WHERE t.dropbox_id = d.id AND t.storage_purged_at IS NULL)`,
      );
    }
    if (q.length > 0) {
      if (UUID_REGEX.test(q)) {
        values.push(q);
        clauses.push(`d.id = $${values.length}::uuid`);
      } else {
        values.push(`%${q}%`);
        clauses.push(`u.email ILIKE $${values.length}`);
      }
    }

    const whereSql =
      clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    values.push(limit, offset);
    const limitIdx = values.length - 1;
    const offsetIdx = values.length;

    const res = await query<ResourceQueryRow>(
      `WITH page AS (
         SELECT
           d.id,
           d.organization_id,
           d.status,
           u.email AS owner_email,
           o.name AS organization_name,
           d.submission_count::int AS item_count,
           d.expires_at,
           d.created_at,
           COUNT(*) OVER()::int AS total_count
         FROM dropboxes d
         JOIN users u ON u.id = d.owner_id
         LEFT JOIN organizations o ON o.id = d.organization_id
         ${whereSql}
         ORDER BY d.created_at DESC
         LIMIT $${limitIdx}
         OFFSET $${offsetIdx}
       )
       SELECT
         p.id,
         p.status,
         p.owner_email,
         p.organization_name,
         COALESCE((
           SELECT SUM(t.total_size_bytes)::bigint
           FROM transfers t
           WHERE t.dropbox_id = p.id
             AND t.storage_purged_at IS NULL
         ), 0)::text AS total_size_bytes,
         p.item_count,
         EXISTS (
           SELECT 1
           FROM org_storage_configs osc
           WHERE osc.organization_id = p.organization_id
             AND osc.enabled = TRUE
         ) AS has_byos_storage,
         NULL::timestamptz AS storage_purged_at,
         (
           SELECT COUNT(*)::int
           FROM abuse_reports ar
           WHERE ar.target_kind = 'dropbox'
             AND ar.target_id = p.id
             AND ar.status = 'open'
         ) AS open_report_count,
         p.expires_at,
         p.created_at,
         p.total_count
       FROM page p
       ORDER BY p.created_at DESC`,
      values,
    );

    return {
      kind,
      resources: res.rows.map((row) => ({
        id: row.id,
        kind: "dropbox",
        status: row.status,
        owner_email: row.owner_email,
        organization_name: row.organization_name,
        total_size_bytes: Number(row.total_size_bytes) || 0,
        item_count: row.item_count,
        has_byos_storage: row.has_byos_storage,
        storage_purged_at: null,
        open_report_count: row.open_report_count,
        expires_at: row.expires_at.toISOString(),
        created_at: row.created_at.toISOString(),
      })),
      total: res.rows[0]?.total_count ?? 0,
      limit,
      offset,
    };
  }

  // kind === "room"
  if (status !== "all") {
    values.push(status);
    clauses.push(`er.status = $${values.length}`);
  }
  if (unpurgedOnly) {
    clauses.push(`er.storage_purged_at IS NULL`);
  }
  if (q.length > 0) {
    if (UUID_REGEX.test(q)) {
      values.push(q);
      clauses.push(`er.id = $${values.length}::uuid`);
    } else {
      values.push(`%${q}%`);
      clauses.push(`u.email ILIKE $${values.length}`);
    }
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  values.push(limit, offset);
  const limitIdx = values.length - 1;
  const offsetIdx = values.length;

  const res = await query<ResourceQueryRow>(
    `WITH page AS (
       SELECT
         er.id,
         er.status,
         u.email AS owner_email,
         o.name AS organization_name,
         er.used_bytes::text AS total_size_bytes,
         (er.storage_org_id IS NOT NULL) AS has_byos_storage,
         er.storage_purged_at,
         er.expires_at,
         er.created_at,
         COUNT(*) OVER()::int AS total_count
       FROM exchange_rooms er
       JOIN users u ON u.id = er.creator_user_id
       LEFT JOIN organizations o ON o.id = COALESCE(er.organization_id, er.storage_org_id)
       ${whereSql}
       ORDER BY er.created_at DESC
       LIMIT $${limitIdx}
       OFFSET $${offsetIdx}
     )
     SELECT
       p.id,
       p.status,
       p.owner_email,
       p.organization_name,
       p.total_size_bytes,
       (
         SELECT COUNT(*)::int
         FROM room_items ri
         WHERE ri.room_id = p.id
           AND ri.status <> 'purged'
       ) AS item_count,
       p.has_byos_storage,
       p.storage_purged_at,
       (
         SELECT COUNT(*)::int
         FROM abuse_reports ar
         WHERE ar.target_kind = 'room'
           AND ar.target_id = p.id
           AND ar.status = 'open'
       ) AS open_report_count,
       p.expires_at,
       p.created_at,
       p.total_count
     FROM page p
     ORDER BY p.created_at DESC`,
    values,
  );

  return {
    kind,
    resources: res.rows.map((row) => ({
      id: row.id,
      kind: "room",
      status: row.status,
      owner_email: row.owner_email,
      organization_name: row.organization_name,
      total_size_bytes: Number(row.total_size_bytes) || 0,
      item_count: row.item_count,
      has_byos_storage: row.has_byos_storage,
      storage_purged_at: row.storage_purged_at
        ? row.storage_purged_at.toISOString()
        : null,
      open_report_count: row.open_report_count,
      expires_at: row.expires_at.toISOString(),
      created_at: row.created_at.toISOString(),
    })),
    total: res.rows[0]?.total_count ?? 0,
    limit,
    offset,
  };
}

export interface OperatorBulkTakedownSummary {
  readonly target_kind: OperatorResourceKind;
  readonly requested_count: number;
  readonly found_count: number;
  readonly purged_count: number;
  readonly reports_actioned: number;
  readonly results: readonly OperatorTakedownResult[];
}

export async function executeOperatorBulkTakedown(params: {
  targetKind: OperatorResourceKind;
  targetIds: readonly string[];
  reason: string;
  operatorUserId: string;
  ipHash: string;
  origin: string;
}): Promise<OperatorBulkTakedownSummary> {
  const uniqueIds = Array.from(new Set(params.targetIds));
  const results: OperatorTakedownResult[] = [];

  for (const targetId of uniqueIds) {
    const itemResult = await executeOperatorTakedown({
      targetKind: params.targetKind,
      targetId,
      reason: params.reason,
      operatorUserId: params.operatorUserId,
      ipHash: params.ipHash,
      origin: params.origin,
    });
    results.push(itemResult);
  }

  const foundCount = results.filter((r) => r.resource_found).length;
  const purgedCount = results.filter((r) => r.storage_purged).length;
  const reportsActioned = results.reduce(
    (sum, r) => sum + r.reports_actioned,
    0,
  );

  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.resource_bulk_takedown",
      targetId: `${params.targetKind}:batch:${uniqueIds.length}`,
      metadata: {
        target_kind: params.targetKind,
        requested_count: uniqueIds.length,
        found_count: foundCount,
        purged_count: purgedCount,
        reports_actioned: reportsActioned,
        reason: params.reason,
        target_ids: uniqueIds.join(","),
      },
      ipHash: params.ipHash,
    });
  });

  return {
    target_kind: params.targetKind,
    requested_count: uniqueIds.length,
    found_count: foundCount,
    purged_count: purgedCount,
    reports_actioned: reportsActioned,
    results,
  };
}

export interface OperatorResourceExpiryResult {
  readonly id: string;
  readonly target_kind: OperatorResourceKind;
  readonly status: string;
  readonly expires_at: string;
}

export async function updateOperatorResourceExpiry(params: {
  targetKind: OperatorResourceKind;
  targetId: string;
  action: "expire_now" | "extend";
  extendHours?: number;
  reason: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<OperatorResourceExpiryResult> {
  const {
    targetKind,
    targetId,
    action,
    extendHours,
    reason,
    operatorUserId,
    ipHash,
  } = params;

  return withTransaction(async (client) => {
    const nowMs = Date.now();
    const maxExpiresAt = new Date(nowMs + MAX_EXTENSION_WINDOW_MS);

    if (targetKind === "transfer") {
      const pre = await client.query<{
        id: string;
        status: string;
        expires_at: Date;
        storage_purged_at: Date | null;
      }>(
        `SELECT id, status, expires_at, storage_purged_at
         FROM transfers
         WHERE id = $1
         FOR UPDATE`,
        [targetId],
      );
      const row = pre.rows[0];
      if (!row) {
        throw new OperatorActionError(404, "Transfer not found.");
      }
      if (row.status === "burned") {
        throw new OperatorActionError(
          409,
          "Cannot update expiration of a burned transfer.",
        );
      }
      if (action === "extend" && row.storage_purged_at !== null) {
        throw new OperatorActionError(
          409,
          "Cannot extend a transfer whose ciphertext has already been purged.",
        );
      }

      const nextExpiresAt =
        action === "expire_now"
          ? new Date(nowMs)
          : new Date(
              Math.min(
                maxExpiresAt.getTime(),
                Math.max(nowMs, row.expires_at.getTime()) +
                  (extendHours ?? 24) * 3_600_000,
              ),
            );

      const upd = await client.query<{ status: string; expires_at: Date }>(
        action === "expire_now"
          ? `UPDATE transfers
             SET expires_at = $2,
                 status = CASE WHEN status IN ('active', 'pending') THEN 'expired' ELSE status END,
                 server_key_share = NULL
             WHERE id = $1
             RETURNING status, expires_at`
          : `UPDATE transfers
             SET expires_at = $2,
                 status = CASE WHEN status = 'expired' AND storage_purged_at IS NULL THEN 'active' ELSE status END
             WHERE id = $1
             RETURNING status, expires_at`,
        [targetId, nextExpiresAt.toISOString()],
      );
      const updated = upd.rows[0]!;

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: operatorUserId,
        actorUserId: operatorUserId,
        eventType: "operator.resource_expiry_updated",
        targetId,
        metadata: {
          target_kind: "transfer",
          action,
          extend_hours: action === "extend" ? (extendHours ?? null) : null,
          previous_status: row.status,
          new_status: updated.status,
          previous_expires_at: row.expires_at.toISOString(),
          new_expires_at: updated.expires_at.toISOString(),
          reason,
        },
        ipHash,
      });

      return {
        id: targetId,
        target_kind: "transfer",
        status: updated.status,
        expires_at: updated.expires_at.toISOString(),
      };
    }

    if (targetKind === "dropbox") {
      const pre = await client.query<{
        id: string;
        status: string;
        expires_at: Date;
      }>(
        `SELECT id, status, expires_at
         FROM dropboxes
         WHERE id = $1
         FOR UPDATE`,
        [targetId],
      );
      const row = pre.rows[0];
      if (!row) {
        throw new OperatorActionError(404, "File request not found.");
      }
      if (row.status === "closed") {
        throw new OperatorActionError(
          409,
          "Cannot update expiration of a closed file request.",
        );
      }

      const nextExpiresAt =
        action === "expire_now"
          ? new Date(nowMs)
          : new Date(
              Math.min(
                maxExpiresAt.getTime(),
                Math.max(nowMs, row.expires_at.getTime()) +
                  (extendHours ?? 24) * 3_600_000,
              ),
            );

      const upd = await client.query<{ status: string; expires_at: Date }>(
        action === "expire_now"
          ? `UPDATE dropboxes
             SET expires_at = $2,
                 status = CASE WHEN status = 'active' THEN 'expired' ELSE status END
             WHERE id = $1
             RETURNING status, expires_at`
          : `UPDATE dropboxes
             SET expires_at = $2,
                 status = CASE WHEN status = 'expired' THEN 'active' ELSE status END
             WHERE id = $1
             RETURNING status, expires_at`,
        [targetId, nextExpiresAt.toISOString()],
      );
      const updated = upd.rows[0]!;

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: operatorUserId,
        actorUserId: operatorUserId,
        eventType: "operator.resource_expiry_updated",
        targetId,
        metadata: {
          target_kind: "dropbox",
          action,
          extend_hours: action === "extend" ? (extendHours ?? null) : null,
          previous_status: row.status,
          new_status: updated.status,
          previous_expires_at: row.expires_at.toISOString(),
          new_expires_at: updated.expires_at.toISOString(),
          reason,
        },
        ipHash,
      });

      return {
        id: targetId,
        target_kind: "dropbox",
        status: updated.status,
        expires_at: updated.expires_at.toISOString(),
      };
    }

    // targetKind === "room"
    const pre = await client.query<{
      id: string;
      status: string;
      expires_at: Date;
      storage_purged_at: Date | null;
    }>(
      `SELECT id, status, expires_at, storage_purged_at
       FROM exchange_rooms
       WHERE id = $1
       FOR UPDATE`,
      [targetId],
    );
    const row = pre.rows[0];
    if (!row) {
      throw new OperatorActionError(404, "Client room not found.");
    }
    if (row.status === "burned") {
      throw new OperatorActionError(
        409,
        "Cannot update expiration of a burned client room.",
      );
    }
    if (action === "extend" && row.storage_purged_at !== null) {
      throw new OperatorActionError(
        409,
        "Cannot extend a client room whose storage has already been purged.",
      );
    }

    const nextExpiresAt =
      action === "expire_now"
        ? new Date(nowMs)
        : new Date(
            Math.min(
              maxExpiresAt.getTime(),
              Math.max(nowMs, row.expires_at.getTime()) +
                (extendHours ?? 24) * 3_600_000,
            ),
          );

    const upd = await client.query<{ status: string; expires_at: Date }>(
      action === "expire_now"
        ? `UPDATE exchange_rooms
           SET expires_at = $2,
               status = CASE WHEN status = 'active' THEN 'expired' ELSE status END
           WHERE id = $1
           RETURNING status, expires_at`
        : `UPDATE exchange_rooms
           SET expires_at = $2,
               status = CASE WHEN status = 'expired' AND storage_purged_at IS NULL THEN 'active' ELSE status END
           WHERE id = $1
           RETURNING status, expires_at`,
      [targetId, nextExpiresAt.toISOString()],
    );
    const updated = upd.rows[0]!;

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.resource_expiry_updated",
      targetId,
      metadata: {
        target_kind: "room",
        action,
        extend_hours: action === "extend" ? (extendHours ?? null) : null,
        previous_status: row.status,
        new_status: updated.status,
        previous_expires_at: row.expires_at.toISOString(),
        new_expires_at: updated.expires_at.toISOString(),
        reason,
      },
      ipHash,
    });

    return {
      id: targetId,
      target_kind: "room",
      status: updated.status,
      expires_at: updated.expires_at.toISOString(),
    };
  });
}

export interface OperatorQueueSummary {
  readonly pending: number;
  readonly running: number;
  readonly failed: number;
  readonly dead_letter: number;
  readonly completed_24h: number;
  readonly last_completed_at: string | null;
}

export interface OperatorJobEntry {
  readonly id: string;
  readonly job_type: string;
  readonly status: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly attempts: number;
  readonly max_attempts: number;
  readonly run_at: string;
  readonly locked_by: string | null;
  readonly last_error: string | null;
  readonly created_at: string;
  readonly completed_at: string | null;
}

export interface OperatorWebhookDeliveryEntry {
  readonly id: string;
  readonly webhook_id: string;
  readonly event_type: string;
  readonly status: string;
  readonly attempt_count: number;
  readonly last_status_code: number | null;
  readonly last_error: string | null;
  readonly next_attempt_at: string;
  readonly created_at: string;
}

export interface OperatorQueuesData {
  readonly server_time: string;
  readonly summary: OperatorQueueSummary;
  readonly jobs: readonly OperatorJobEntry[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly failed_webhook_deliveries: readonly OperatorWebhookDeliveryEntry[];
}

export async function getOperatorQueuesData(params?: {
  status?: OperatorJobStatusFilter;
  jobType?: string;
  limit?: number;
  offset?: number;
}): Promise<OperatorQueuesData> {
  const status = params?.status ?? "all";
  const jobType = params?.jobType?.trim() ?? "";
  const limit = Math.min(100, Math.max(1, params?.limit ?? 25));
  const offset = Math.max(0, params?.offset ?? 0);

  const values: unknown[] = [];
  const clauses: string[] = [];
  if (status !== "all") {
    values.push(status);
    clauses.push(`status = $${values.length}`);
  }
  if (jobType !== "" && jobType !== "all") {
    values.push(jobType);
    clauses.push(`job_type = $${values.length}`);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  values.push(limit, offset);
  const limitIdx = values.length - 1;
  const offsetIdx = values.length;

  const [summaryRes, jobsRes, deliveriesRes] = await Promise.all([
    query<{
      pending: number;
      running: number;
      failed: number;
      dead_letter: number;
      completed_24h: number;
      last_completed_at: Date | null;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
         COUNT(*) FILTER (WHERE status = 'running')::int AS running,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
         COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter,
         COUNT(*) FILTER (
           WHERE status = 'completed'
             AND completed_at >= NOW() - INTERVAL '24 hours'
         )::int AS completed_24h,
         MAX(completed_at) AS last_completed_at
       FROM background_jobs`,
    ),
    query<{
      id: string;
      job_type: string;
      status: string;
      payload_json: unknown;
      attempts: number;
      max_attempts: number;
      run_at: Date;
      locked_by: string | null;
      last_error: string | null;
      created_at: Date;
      completed_at: Date | null;
      total_count: number;
    }>(
      `SELECT
         id,
         job_type,
         status,
         payload_json,
         attempts,
         max_attempts,
         run_at,
         locked_by,
         last_error,
         created_at,
         completed_at,
         COUNT(*) OVER()::int AS total_count
       FROM background_jobs
       ${whereSql}
       ORDER BY
         CASE status
           WHEN 'dead_letter' THEN 0
           WHEN 'failed' THEN 1
           WHEN 'running' THEN 2
           WHEN 'pending' THEN 3
           ELSE 4
         END ASC,
         created_at DESC
       LIMIT $${limitIdx}
       OFFSET $${offsetIdx}`,
      values,
    ),
    query<{
      id: string;
      webhook_id: string;
      event_type: string;
      status: string;
      attempt_count: number;
      last_status_code: number | null;
      last_error: string | null;
      next_attempt_at: Date;
      created_at: Date;
    }>(
      `SELECT
         id,
         webhook_id,
         event_type,
         status,
         attempt_count,
         last_status_code,
         last_error,
         next_attempt_at,
         created_at
       FROM webhook_deliveries
       WHERE status IN ('failed', 'dead_letter')
       ORDER BY created_at DESC
       LIMIT 50`,
    ),
  ]);

  const s = summaryRes.rows[0];
  return {
    server_time: new Date().toISOString(),
    summary: {
      pending: s?.pending ?? 0,
      running: s?.running ?? 0,
      failed: s?.failed ?? 0,
      dead_letter: s?.dead_letter ?? 0,
      completed_24h: s?.completed_24h ?? 0,
      last_completed_at: s?.last_completed_at
        ? s.last_completed_at.toISOString()
        : null,
    },
    jobs: jobsRes.rows.map((row) => ({
      id: row.id,
      job_type: row.job_type,
      status: row.status,
      payload: sanitizeDeadLetterPayload(row.job_type, row.payload_json),
      attempts: row.attempts,
      max_attempts: row.max_attempts,
      run_at: row.run_at.toISOString(),
      locked_by: row.locked_by,
      last_error: row.last_error,
      created_at: row.created_at.toISOString(),
      completed_at: row.completed_at ? row.completed_at.toISOString() : null,
    })),
    total: jobsRes.rows[0]?.total_count ?? 0,
    limit,
    offset,
    failed_webhook_deliveries: deliveriesRes.rows.map((d) => ({
      id: d.id,
      webhook_id: d.webhook_id,
      event_type: d.event_type,
      status: d.status,
      attempt_count: d.attempt_count,
      last_status_code: d.last_status_code,
      last_error: d.last_error,
      next_attempt_at: d.next_attempt_at.toISOString(),
      created_at: d.created_at.toISOString(),
    })),
  };
}

export async function retryOperatorJob(params: {
  jobId: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{
  readonly id: string;
  readonly job_type: string;
  readonly status: string;
  readonly attempts: number;
  readonly run_at: string;
}> {
  return withTransaction(async (client) => {
    const existingRes = await client.query<{
      id: string;
      job_type: string;
      status: string;
    }>(
      `SELECT id, job_type, status
       FROM background_jobs
       WHERE id = $1
         AND status IN ('dead_letter', 'failed')
       FOR UPDATE`,
      [params.jobId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new OperatorActionError(
        404,
        "Retryable failed or dead-letter job not found.",
      );
    }

    if (
      existing.job_type === "reaper.sweep" ||
      existing.job_type === "webhooks.dispatch" ||
      existing.job_type === "sentinel.sweep"
    ) {
      const dupRes = await client.query<{ id: string }>(
        `SELECT id
         FROM background_jobs
         WHERE job_type = $1
           AND status IN ('pending', 'running', 'failed')
           AND id <> $2
         LIMIT 1`,
        [existing.job_type, existing.id],
      );
      if (dupRes.rowCount && dupRes.rowCount > 0) {
        throw new OperatorActionError(
          409,
          `An active ${existing.job_type} job is already queued or running.`,
        );
      }
    }

    const res = await client.query<{
      id: string;
      job_type: string;
      status: string;
      attempts: number;
      run_at: Date;
    }>(
      `UPDATE background_jobs
       SET status = 'pending',
           attempts = 0,
           run_at = NOW(),
           locked_at = NULL,
           locked_by = NULL,
           last_error = NULL,
           completed_at = NULL
       WHERE id = $1
         AND status IN ('dead_letter', 'failed')
       RETURNING id, job_type, status, attempts, run_at`,
      [params.jobId],
    );
    const job = res.rows[0];
    if (!job) {
      throw new OperatorActionError(
        404,
        "Retryable failed or dead-letter job not found.",
      );
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.job_retried",
      targetId: job.id,
      metadata: { job_type: job.job_type },
      ipHash: params.ipHash,
    });

    return {
      id: job.id,
      job_type: job.job_type,
      status: job.status,
      attempts: job.attempts,
      run_at: job.run_at.toISOString(),
    };
  });
}

export async function retryOperatorDeadLetterJobs(params: {
  jobType?: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{ readonly retried_count: number; readonly job_type: string | null }> {
  const filterType = params.jobType?.trim() || null;

  return withTransaction(async (client) => {
    const res = filterType
      ? await client.query<{ id: string }>(
          `WITH candidates AS (
             SELECT id,
                    job_type,
                    ROW_NUMBER() OVER (PARTITION BY job_type ORDER BY created_at ASC) AS periodic_rn
             FROM background_jobs bj
             WHERE bj.status = 'dead_letter'
               AND bj.job_type = $1
               AND (
                 bj.job_type NOT IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep')
                 OR NOT EXISTS (
                   SELECT 1
                   FROM background_jobs active
                   WHERE active.job_type = bj.job_type
                     AND active.status IN ('pending', 'running', 'failed')
                 )
               )
             ORDER BY bj.created_at ASC
             LIMIT 100
             FOR UPDATE OF bj SKIP LOCKED
           )
           UPDATE background_jobs bj
           SET status = 'pending',
               attempts = 0,
               run_at = NOW(),
               locked_at = NULL,
               locked_by = NULL,
               last_error = NULL,
               completed_at = NULL
           FROM candidates c
           WHERE bj.id = c.id
             AND (
               c.job_type NOT IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep')
               OR c.periodic_rn = 1
             )
           RETURNING bj.id`,
          [filterType],
        )
      : await client.query<{ id: string }>(
          `WITH candidates AS (
             SELECT id,
                    job_type,
                    ROW_NUMBER() OVER (PARTITION BY job_type ORDER BY created_at ASC) AS periodic_rn
             FROM background_jobs bj
             WHERE bj.status = 'dead_letter'
               AND (
                 bj.job_type NOT IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep')
                 OR NOT EXISTS (
                   SELECT 1
                   FROM background_jobs active
                   WHERE active.job_type = bj.job_type
                     AND active.status IN ('pending', 'running', 'failed')
                 )
               )
             ORDER BY bj.created_at ASC
             LIMIT 100
             FOR UPDATE OF bj SKIP LOCKED
           )
           UPDATE background_jobs bj
           SET status = 'pending',
               attempts = 0,
               run_at = NOW(),
               locked_at = NULL,
               locked_by = NULL,
               last_error = NULL,
               completed_at = NULL
           FROM candidates c
           WHERE bj.id = c.id
             AND (
               c.job_type NOT IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep')
               OR c.periodic_rn = 1
             )
           RETURNING bj.id`,
        );

    const retriedCount = res.rowCount ?? 0;

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.jobs_bulk_retried",
      targetId: filterType ?? "all",
      metadata: {
        job_type: filterType,
        retried_count: retriedCount,
      },
      ipHash: params.ipHash,
    });

    return {
      retried_count: retriedCount,
      job_type: filterType,
    };
  });
}

export async function dismissOperatorJob(params: {
  jobId: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{ readonly id: string; readonly job_type: string; readonly previous_status: string }> {
  return withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      job_type: string;
      status: string;
    }>(
      `DELETE FROM background_jobs
       WHERE id = $1
         AND status IN ('dead_letter', 'failed')
       RETURNING id, job_type, status`,
      [params.jobId],
    );
    const deleted = res.rows[0];
    if (!deleted) {
      throw new OperatorActionError(
        404,
        "Dismissible failed or dead-letter job not found.",
      );
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.job_dismissed",
      targetId: deleted.id,
      metadata: {
        job_type: deleted.job_type,
        previous_status: deleted.status,
      },
      ipHash: params.ipHash,
    });

    return {
      id: deleted.id,
      job_type: deleted.job_type,
      previous_status: deleted.status,
    };
  });
}

export async function triggerOperatorReaperSweep(params: {
  operatorUserId: string;
  ipHash: string;
}): Promise<ReaperSweepSummary> {
  const summary = await runReaperSweep();

  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.reaper_triggered",
      targetId: "reaper.sweep",
      metadata: {
        purged_count: summary.purged_count,
        pending_orphans_purged: summary.pending_orphans_purged,
        expired_purged: summary.expired_purged,
        burned_purged: summary.burned_purged,
        failed_count: summary.failed_count,
        otps_purged: summary.otps_purged,
        rate_limits_purged: summary.rate_limits_purged,
      },
      ipHash: params.ipHash,
    });
  });

  return summary;
}

export async function triggerOperatorWebhookDispatch(params: {
  operatorUserId: string;
  ipHash: string;
}): Promise<WebhookDispatchSummary> {
  const summary = await runWebhookDispatchBatch();

  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.webhooks_triggered",
      targetId: "webhooks.dispatch",
      metadata: {
        claimed: summary.claimed,
        delivered: summary.delivered,
        failed: summary.failed,
        dead_letter: summary.dead_letter,
      },
      ipHash: params.ipHash,
    });
  });

  return summary;
}

export interface OperatorOrgSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly owner_email: string;
  readonly active_member_count: number;
  readonly pending_member_count: number;
  readonly portal_enabled: boolean;
  readonly portal_slug: string | null;
  readonly has_byos_enabled: boolean;
  readonly verified_custom_domains: readonly string[];
  readonly active_dropbox_count: number;
  readonly active_room_count: number;
  readonly active_storage_bytes: number;
  readonly created_at: string;
}

export interface OperatorOrgsListResult {
  readonly orgs: readonly OperatorOrgSummary[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export async function listOperatorOrgs(params: {
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<OperatorOrgsListResult> {
  const q = params.q?.trim() ?? "";
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const offset = Math.max(0, params.offset ?? 0);

  const values: unknown[] = [];
  let whereSql = "";
  if (q.length > 0) {
    if (UUID_REGEX.test(q)) {
      values.push(q);
      whereSql = `WHERE o.id = $1::uuid`;
    } else {
      values.push(`%${q}%`);
      whereSql = `WHERE (o.name ILIKE $1 OR o.slug ILIKE $1 OR owner.email ILIKE $1)`;
    }
  }

  values.push(limit, offset);
  const limitIdx = values.length - 1;
  const offsetIdx = values.length;

  const res = await query<{
    id: string;
    name: string;
    slug: string;
    owner_email: string;
    active_member_count: number;
    pending_member_count: number;
    portal_enabled: boolean;
    portal_slug: string | null;
    has_byos_enabled: boolean;
    verified_custom_domains: string[] | null;
    active_dropbox_count: number;
    active_room_count: number;
    active_storage_bytes: string;
    created_at: Date;
    total_count: number;
  }>(
    `SELECT
       o.id,
       o.name,
       o.slug,
       owner.email AS owner_email,
       (
         SELECT COUNT(*)::int
         FROM organization_members om
         WHERE om.organization_id = o.id
           AND om.status = 'active'
       ) AS active_member_count,
       (
         SELECT COUNT(*)::int
         FROM organization_members om
         WHERE om.organization_id = o.id
           AND om.status = 'pending'
       ) AS pending_member_count,
       o.portal_enabled,
       o.portal_slug,
       COALESCE(osc.enabled, FALSE) AS has_byos_enabled,
       ARRAY(
         SELECT ocd.hostname
         FROM org_custom_domains ocd
         WHERE ocd.organization_id = o.id
           AND ocd.status = 'verified'
         ORDER BY ocd.hostname ASC
       ) AS verified_custom_domains,
       (
         SELECT COUNT(*)::int
         FROM dropboxes d
         WHERE d.organization_id = o.id
           AND d.status = 'active'
       ) AS active_dropbox_count,
       (
         SELECT COUNT(*)::int
         FROM exchange_rooms er
         WHERE er.organization_id = o.id
           AND er.status = 'active'
       ) AS active_room_count,
       (
         COALESCE((
           SELECT SUM(t.total_size_bytes)::bigint
           FROM transfers t
           LEFT JOIN dropboxes d ON d.id = t.dropbox_id
           WHERE t.storage_purged_at IS NULL
             AND COALESCE(t.storage_org_id, d.organization_id) = o.id
         ), 0)
         +
         COALESCE((
           SELECT SUM(er.used_bytes)::bigint
           FROM exchange_rooms er
           WHERE er.storage_purged_at IS NULL
             AND COALESCE(er.organization_id, er.storage_org_id) = o.id
         ), 0)
       )::text AS active_storage_bytes,
       o.created_at,
       COUNT(*) OVER()::int AS total_count
     FROM organizations o
     JOIN users owner ON owner.id = o.owner_id
     LEFT JOIN org_storage_configs osc ON osc.organization_id = o.id
     ${whereSql}
     ORDER BY o.created_at DESC
     LIMIT $${limitIdx}
     OFFSET $${offsetIdx}`,
    values,
  );

  return {
    orgs: res.rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      owner_email: row.owner_email,
      active_member_count: row.active_member_count,
      pending_member_count: row.pending_member_count,
      portal_enabled: row.portal_enabled,
      portal_slug: row.portal_slug,
      has_byos_enabled: row.has_byos_enabled,
      verified_custom_domains: row.verified_custom_domains ?? [],
      active_dropbox_count: row.active_dropbox_count,
      active_room_count: row.active_room_count,
      active_storage_bytes: Number(row.active_storage_bytes) || 0,
      created_at: row.created_at.toISOString(),
    })),
    total: res.rows[0]?.total_count ?? 0,
    limit,
    offset,
  };
}

export async function toggleOperatorOrgPortal(params: {
  orgId: string;
  portalEnabled: boolean;
  reason: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{
  readonly id: string;
  readonly name: string;
  readonly portal_enabled: boolean;
  readonly portal_slug: string | null;
}> {
  return withTransaction(async (client) => {
    const pre = await client.query<{
      id: string;
      name: string;
      portal_enabled: boolean;
      portal_slug: string | null;
    }>(
      `SELECT id, name, portal_enabled, portal_slug
       FROM organizations
       WHERE id = $1
       FOR UPDATE`,
      [params.orgId],
    );
    const existing = pre.rows[0];
    if (!existing) {
      throw new OperatorActionError(404, "Organization not found.");
    }

    const upd = await client.query<{
      id: string;
      name: string;
      portal_enabled: boolean;
      portal_slug: string | null;
    }>(
      `UPDATE organizations
       SET portal_enabled = $2
       WHERE id = $1
       RETURNING id, name, portal_enabled, portal_slug`,
      [params.orgId, params.portalEnabled],
    );
    const updated = upd.rows[0]!;

    await insertGovernanceAuditEvent(client, {
      scopeType: "org",
      scopeId: existing.id,
      actorUserId: params.operatorUserId,
      eventType: "operator.org_portal_toggled",
      targetId: existing.id,
      metadata: {
        previous_portal_enabled: existing.portal_enabled,
        new_portal_enabled: updated.portal_enabled,
        portal_slug: updated.portal_slug,
        reason: params.reason,
      },
      ipHash: params.ipHash,
    });

    return updated;
  });
}
