import type {
  AbuseCategory,
  AbuseReportStatus,
  AbuseTargetKind,
} from "@/lib/abuse/validation";
import { cancelStripeSubscription } from "@/lib/billing/stripe";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { dispatchTransferBurnedNotification } from "@/lib/email/notifications";
import {
  normalizePlanTier,
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";
import { isOperatorEmail, parseOperatorEmailAllowlist } from "@/lib/operator/allowlist";
import {
  getDatabaseMigrationStatus,
  type DatabaseMigrationStatus,
} from "@/lib/operator/migrations-status";
import {
  getSystemSettings,
  invalidateSystemSettingsCache,
  mapSystemSettingsRow,
  revokeNonOperatorSessionsForMaintenance,
  SYSTEM_SETTINGS_COLUMNS_SQL,
  type AnnouncementAudience,
  type AnnouncementLevel,
  type MaintenanceScope,
  type SignupAutoCodeAudience,
  type SystemSettings,
  type SystemSettingsRow,
} from "@/lib/operator/settings";
import { burnAndPurgeRoom } from "@/lib/rooms/auth";
import {
  deleteRoomPrefixObjects,
  deleteTransferPrefixObjects,
} from "@/lib/storage/s3";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export interface OperatorPlatformStats {
  readonly total_users: number;
  readonly users_by_plan: {
    readonly free: number;
    readonly pro: number;
    readonly team: number;
  };
  readonly signups_24h: number;
  readonly signups_7d: number;
  readonly beta_users?: number;
  readonly active_transfers: number;
  readonly active_dropboxes: number;
  readonly active_rooms: number;
  readonly active_storage_bytes: number;
}

export interface OperatorTopStorageConsumer {
  readonly user_id: string;
  readonly email: string;
  readonly effective_plan_tier: PlanTier;
  readonly active_transfers: number;
  readonly active_rooms: number;
  readonly active_storage_bytes: number;
}

export interface OperatorOverviewData {
  readonly counts: {
    readonly open_reports: number;
    readonly actioned_reports: number;
    readonly dismissed_reports: number;
    readonly dead_letter_jobs: number;
    readonly failed_jobs: number;
    readonly pending_jobs: number;
    readonly unpurged_expired_transfers: number;
    readonly unpurged_expired_rooms: number;
    readonly new_feedback?: number;
  };
  readonly platform: OperatorPlatformStats;
  readonly settings: SystemSettings;
  readonly migrations?: DatabaseMigrationStatus;
  readonly top_storage_users: readonly OperatorTopStorageConsumer[];
  readonly recent_audit: readonly OperatorAuditSummary[];
}

export interface OperatorAuditSummary {
  readonly id: string;
  readonly event_type: string;
  readonly target_id: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly created_at: string;
}

export interface AbuseReportSummary {
  readonly id: string;
  readonly target_kind: AbuseTargetKind;
  readonly target_id: string;
  readonly category: AbuseCategory;
  readonly reason: string;
  readonly reporter_ip_hash_prefix: string;
  readonly status: AbuseReportStatus;
  readonly resolution_note: string | null;
  readonly reviewed_at: string | null;
  readonly created_at: string;
}

export type ResourceMetadataLookup =
  | {
      readonly found: false;
      readonly target_kind: AbuseTargetKind;
      readonly target_id: string;
      readonly open_report_count: number;
    }
  | {
      readonly found: true;
      readonly target_kind: "transfer";
      readonly target_id: string;
      readonly status: string;
      readonly direction: string;
      readonly delivery_mode: string;
      readonly chunk_count: number;
      readonly total_size_bytes: number;
      readonly burn_after_view: boolean;
      readonly download_count: number;
      readonly max_downloads: number | null;
      readonly has_byos_storage: boolean;
      readonly storage_purged_at: string | null;
      readonly expires_at: string;
      readonly created_at: string;
      readonly open_report_count: number;
    }
  | {
      readonly found: true;
      readonly target_kind: "dropbox";
      readonly target_id: string;
      readonly status: string;
      readonly is_organization_dropbox: boolean;
      readonly submission_count: number;
      readonly max_submissions: number;
      readonly max_size_bytes: number;
      readonly listed_on_portal: boolean;
      readonly expires_at: string;
      readonly created_at: string;
      readonly open_report_count: number;
    }
  | {
      readonly found: true;
      readonly target_kind: "room";
      readonly target_id: string;
      readonly status: string;
      readonly is_organization_room: boolean;
      readonly pin_required: boolean;
      readonly active_item_count: number;
      readonly max_items: number;
      readonly used_bytes: number;
      readonly max_total_bytes: number;
      readonly has_byos_storage: boolean;
      readonly burned_at: string | null;
      readonly storage_purged_at: string | null;
      readonly expires_at: string;
      readonly created_at: string;
      readonly open_report_count: number;
    };

export async function getOperatorOverview(): Promise<OperatorOverviewData> {
  const [
    reportsRes,
    jobsRes,
    transfersRes,
    roomsRes,
    auditRes,
    usersStatsRes,
    activeCountsRes,
    topStorageRes,
    settings,
    newFeedbackRes,
    migrations,
  ] = await Promise.all([
    query<{
      open_count: number;
      actioned_count: number;
      dismissed_count: number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'open')::int AS open_count,
         COUNT(*) FILTER (WHERE status = 'actioned')::int AS actioned_count,
         COUNT(*) FILTER (WHERE status = 'dismissed')::int AS dismissed_count
       FROM abuse_reports`,
    ),
    query<{
      dead_letter_count: number;
      failed_count: number;
      pending_count: number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter_count,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_count,
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count
       FROM background_jobs`,
    ),
    query<{ unpurged_count: number }>(
      `SELECT COUNT(*)::int AS unpurged_count
       FROM transfers
       WHERE storage_purged_at IS NULL
         AND (status IN ('expired', 'burned') OR expires_at <= NOW())`,
    ),
    query<{ unpurged_count: number }>(
      `SELECT COUNT(*)::int AS unpurged_count
       FROM exchange_rooms
       WHERE storage_purged_at IS NULL
         AND (status = 'burned' OR expires_at <= NOW())`,
    ),
    query<{
      id: string;
      event_type: string;
      target_id: string | null;
      metadata_json: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT id, event_type, target_id, metadata_json, created_at
       FROM governance_audit_events
       WHERE event_type LIKE 'operator.%'
       ORDER BY seq DESC
       LIMIT 20`,
    ),
    query<{
      total_users: number;
      free_users: number;
      pro_users: number;
      team_users: number;
      signups_24h: number;
      signups_7d: number;
      beta_users: number;
    }>(
      `WITH eff AS (
         SELECT
           created_at,
           signed_up_during_beta,
           CASE
             WHEN plan_override_tier IS NOT NULL
               AND (plan_override_expires_at IS NULL OR plan_override_expires_at > NOW())
             THEN plan_override_tier
             ELSE plan_tier
           END AS effective_tier
         FROM users
       )
       SELECT
         COUNT(*)::int AS total_users,
         COUNT(*) FILTER (WHERE effective_tier = 'free')::int AS free_users,
         COUNT(*) FILTER (WHERE effective_tier = 'pro')::int AS pro_users,
         COUNT(*) FILTER (WHERE effective_tier = 'team')::int AS team_users,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS signups_24h,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS signups_7d,
         COUNT(*) FILTER (WHERE signed_up_during_beta = TRUE)::int AS beta_users
       FROM eff`,
    ).catch(async (err: unknown) => {
      if (
        err &&
        typeof err === "object" &&
        (err as { code?: unknown }).code === "42703"
      ) {
        return query<{
          total_users: number;
          free_users: number;
          pro_users: number;
          team_users: number;
          signups_24h: number;
          signups_7d: number;
          beta_users: number;
        }>(
          `WITH eff AS (
             SELECT
               created_at,
               CASE
                 WHEN plan_override_tier IS NOT NULL
                   AND (plan_override_expires_at IS NULL OR plan_override_expires_at > NOW())
                 THEN plan_override_tier
                 ELSE plan_tier
               END AS effective_tier
             FROM users
           )
           SELECT
             COUNT(*)::int AS total_users,
             COUNT(*) FILTER (WHERE effective_tier = 'free')::int AS free_users,
             COUNT(*) FILTER (WHERE effective_tier = 'pro')::int AS pro_users,
             COUNT(*) FILTER (WHERE effective_tier = 'team')::int AS team_users,
             COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS signups_24h,
             COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS signups_7d,
             0::int AS beta_users
           FROM eff`,
        );
      }
      throw err;
    }),
    query<{
      active_transfers: number;
      active_dropboxes: number;
      active_rooms: number;
      active_storage_bytes: string;
    }>(
      `SELECT
         (
           SELECT COUNT(*)::int
           FROM transfers
           WHERE status IN ('pending', 'active')
             AND expires_at > NOW()
         ) AS active_transfers,
         (
           SELECT COUNT(*)::int
           FROM dropboxes
           WHERE status = 'active'
             AND expires_at > NOW()
         ) AS active_dropboxes,
         (
           SELECT COUNT(*)::int
           FROM exchange_rooms
           WHERE status = 'active'
             AND expires_at > NOW()
         ) AS active_rooms,
         (
           COALESCE(
             (
               SELECT SUM(total_size_bytes)
               FROM transfers
               WHERE status IN ('pending', 'active')
                 AND storage_purged_at IS NULL
                 AND expires_at > NOW()
             ),
             0
           ) +
           COALESCE(
             (
               SELECT SUM(used_bytes)
               FROM exchange_rooms
               WHERE status = 'active'
                 AND storage_purged_at IS NULL
                 AND expires_at > NOW()
             ),
             0
           )
         )::text AS active_storage_bytes`,
    ),
    query<{
      user_id: string;
      email: string;
      plan_tier: string;
      plan_override_tier: string | null;
      plan_override_expires_at: Date | null;
      active_transfers: number;
      active_rooms: number;
      active_storage_bytes: string;
    }>(
      `WITH tx_usage AS (
         SELECT
           COALESCE(sender_id, recipient_id) AS owner_id,
           COUNT(*)::int AS active_transfers,
           COALESCE(SUM(total_size_bytes), 0)::bigint AS tx_bytes
         FROM transfers
         WHERE status IN ('pending', 'active')
           AND storage_purged_at IS NULL
           AND expires_at > NOW()
           AND COALESCE(sender_id, recipient_id) IS NOT NULL
         GROUP BY COALESCE(sender_id, recipient_id)
       ),
       rm_usage AS (
         SELECT
           creator_user_id AS owner_id,
           COUNT(*)::int AS active_rooms,
           COALESCE(SUM(used_bytes), 0)::bigint AS room_bytes
         FROM exchange_rooms
         WHERE status = 'active'
           AND storage_purged_at IS NULL
           AND expires_at > NOW()
         GROUP BY creator_user_id
       )
       SELECT
         u.id AS user_id,
         u.email,
         u.plan_tier,
         u.plan_override_tier,
         u.plan_override_expires_at,
         COALESCE(tx.active_transfers, 0)::int AS active_transfers,
         COALESCE(rm.active_rooms, 0)::int AS active_rooms,
         (COALESCE(tx.tx_bytes, 0) + COALESCE(rm.room_bytes, 0))::text AS active_storage_bytes
       FROM users u
       LEFT JOIN tx_usage tx ON tx.owner_id = u.id
       LEFT JOIN rm_usage rm ON rm.owner_id = u.id
       WHERE u.suspended_at IS NULL
         AND (COALESCE(tx.tx_bytes, 0) + COALESCE(rm.room_bytes, 0)) > 0
       ORDER BY (COALESCE(tx.tx_bytes, 0) + COALESCE(rm.room_bytes, 0)) DESC
       LIMIT 8`,
    ),
    getSystemSettings(),
    query<{ new_count: number }>(
      `SELECT COUNT(*)::int AS new_count
       FROM beta_feedback_submissions
       WHERE status = 'new'`,
    ).catch(() => ({ rows: [{ new_count: 0 }] })),
    getDatabaseMigrationStatus(),
  ]);

  const r = reportsRes.rows[0];
  const j = jobsRes.rows[0];
  const t = transfersRes.rows[0];
  const rm = roomsRes.rows[0];
  const uStats = usersStatsRes.rows[0];
  const act = activeCountsRes.rows[0];

  return {
    counts: {
      open_reports: r?.open_count ?? 0,
      actioned_reports: r?.actioned_count ?? 0,
      dismissed_reports: r?.dismissed_count ?? 0,
      dead_letter_jobs: j?.dead_letter_count ?? 0,
      failed_jobs: j?.failed_count ?? 0,
      pending_jobs: j?.pending_count ?? 0,
      unpurged_expired_transfers: t?.unpurged_count ?? 0,
      unpurged_expired_rooms: rm?.unpurged_count ?? 0,
      new_feedback: newFeedbackRes.rows[0]?.new_count ?? 0,
    },
    platform: {
      total_users: uStats?.total_users ?? 0,
      users_by_plan: {
        free: uStats?.free_users ?? 0,
        pro: uStats?.pro_users ?? 0,
        team: uStats?.team_users ?? 0,
      },
      signups_24h: uStats?.signups_24h ?? 0,
      signups_7d: uStats?.signups_7d ?? 0,
      beta_users: uStats?.beta_users ?? 0,
      active_transfers: act?.active_transfers ?? 0,
      active_dropboxes: act?.active_dropboxes ?? 0,
      active_rooms: act?.active_rooms ?? 0,
      active_storage_bytes: Number(act?.active_storage_bytes ?? 0),
    },
    settings,
    migrations,
    top_storage_users: topStorageRes.rows.map((row) => ({
      user_id: row.user_id,
      email: row.email,
      effective_plan_tier: resolveEffectivePlanTier(
        row.plan_tier,
        row.plan_override_tier,
        row.plan_override_expires_at,
      ),
      active_transfers: row.active_transfers,
      active_rooms: row.active_rooms,
      active_storage_bytes: Number(row.active_storage_bytes ?? 0),
    })),
    recent_audit: auditRes.rows.map((row) => ({
      id: row.id,
      event_type: row.event_type,
      target_id: row.target_id,
      metadata: row.metadata_json ?? {},
      created_at: row.created_at.toISOString(),
    })),
  };
}

export async function listAbuseReports(params?: {
  status?: AbuseReportStatus | "all";
  limit?: number;
}): Promise<AbuseReportSummary[]> {
  const status = params?.status ?? "open";
  const limit = Math.min(100, Math.max(1, params?.limit ?? 50));

  const res =
    status === "all"
      ? await query<{
          id: string;
          target_kind: AbuseTargetKind;
          target_id: string;
          category: AbuseCategory;
          reason: string;
          reporter_ip_hash: string;
          status: AbuseReportStatus;
          resolution_note: string | null;
          reviewed_at: Date | null;
          created_at: Date;
        }>(
          `SELECT
             id,
             target_kind,
             target_id,
             category,
             reason,
             reporter_ip_hash,
             status,
             resolution_note,
             reviewed_at,
             created_at
           FROM abuse_reports
           ORDER BY
             CASE WHEN status = 'open' THEN 0 ELSE 1 END ASC,
             created_at DESC
           LIMIT $1`,
          [limit],
        )
      : await query<{
          id: string;
          target_kind: AbuseTargetKind;
          target_id: string;
          category: AbuseCategory;
          reason: string;
          reporter_ip_hash: string;
          status: AbuseReportStatus;
          resolution_note: string | null;
          reviewed_at: Date | null;
          created_at: Date;
        }>(
          `SELECT
             id,
             target_kind,
             target_id,
             category,
             reason,
             reporter_ip_hash,
             status,
             resolution_note,
             reviewed_at,
             created_at
           FROM abuse_reports
           WHERE status = $1
           ORDER BY created_at DESC
           LIMIT $2`,
          [status, limit],
        );

  return res.rows.map((row) => ({
    id: row.id,
    target_kind: row.target_kind,
    target_id: row.target_id,
    category: row.category,
    reason: row.reason,
    reporter_ip_hash_prefix: row.reporter_ip_hash.slice(0, 12),
    status: row.status,
    resolution_note: row.resolution_note,
    reviewed_at: row.reviewed_at ? row.reviewed_at.toISOString() : null,
    created_at: row.created_at.toISOString(),
  }));
}

export async function triageAbuseReport(params: {
  reportId: string;
  status: "dismissed" | "actioned";
  resolutionNote?: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<AbuseReportSummary | null> {
  return withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      target_kind: AbuseTargetKind;
      target_id: string;
      category: AbuseCategory;
      reason: string;
      reporter_ip_hash: string;
      status: AbuseReportStatus;
      resolution_note: string | null;
      reviewed_at: Date | null;
      created_at: Date;
    }>(
      `UPDATE abuse_reports
       SET status = $2,
           resolution_note = COALESCE($3, resolution_note),
           reviewed_by_user_id = $4,
           reviewed_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         target_kind,
         target_id,
         category,
         reason,
         reporter_ip_hash,
         status,
         resolution_note,
         reviewed_at,
         created_at`,
      [
        params.reportId,
        params.status,
        params.resolutionNote ?? null,
        params.operatorUserId,
      ],
    );

    const row = res.rows[0];
    if (!row) {
      return null;
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.report_triaged",
      targetId: row.id,
      metadata: {
        target_kind: row.target_kind,
        target_id: row.target_id,
        new_status: row.status,
      },
      ipHash: params.ipHash,
    });

    return {
      id: row.id,
      target_kind: row.target_kind,
      target_id: row.target_id,
      category: row.category,
      reason: row.reason,
      reporter_ip_hash_prefix: row.reporter_ip_hash.slice(0, 12),
      status: row.status,
      resolution_note: row.resolution_note,
      reviewed_at: row.reviewed_at ? row.reviewed_at.toISOString() : null,
      created_at: row.created_at.toISOString(),
    };
  });
}

/**
 * Strictly metadata-only lookup by `(targetKind, targetId)`:
 * never reads or exposes ciphertexts, titles, intake schemas, reminder emails, or user emails.
 */
export async function lookupResourceMetadata(
  targetKind: AbuseTargetKind,
  targetId: string,
): Promise<ResourceMetadataLookup> {
  const reportCountRes = await query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
     FROM abuse_reports
     WHERE target_kind = $1
       AND target_id = $2
       AND status = 'open'`,
    [targetKind, targetId],
  );
  const openReportCount = reportCountRes.rows[0]?.cnt ?? 0;

  if (targetKind === "transfer") {
    const res = await query<{
      id: string;
      status: string;
      direction: string;
      delivery_mode: string;
      chunk_count: number;
      total_size_bytes: string;
      burn_after_view: boolean;
      download_count: number;
      max_downloads: number | null;
      storage_org_id: string | null;
      storage_purged_at: Date | null;
      expires_at: Date;
      created_at: Date;
    }>(
      `SELECT
         id,
         status,
         direction,
         delivery_mode,
         chunk_count,
         total_size_bytes,
         burn_after_view,
         download_count,
         max_downloads,
         storage_org_id,
         storage_purged_at,
         expires_at,
         created_at
       FROM transfers
       WHERE id = $1
       LIMIT 1`,
      [targetId],
    );
    const row = res.rows[0];
    if (!row) {
      return {
        found: false,
        target_kind: targetKind,
        target_id: targetId,
        open_report_count: openReportCount,
      };
    }
    return {
      found: true,
      target_kind: "transfer",
      target_id: row.id,
      status: row.status,
      direction: row.direction,
      delivery_mode: row.delivery_mode,
      chunk_count: row.chunk_count,
      total_size_bytes: Number(row.total_size_bytes),
      burn_after_view: row.burn_after_view,
      download_count: row.download_count,
      max_downloads: row.max_downloads,
      has_byos_storage: row.storage_org_id !== null,
      storage_purged_at: row.storage_purged_at
        ? row.storage_purged_at.toISOString()
        : null,
      expires_at: row.expires_at.toISOString(),
      created_at: row.created_at.toISOString(),
      open_report_count: openReportCount,
    };
  }

  if (targetKind === "dropbox") {
    const res = await query<{
      id: string;
      status: string;
      organization_id: string | null;
      submission_count: number;
      max_submissions: number;
      max_size_bytes: string;
      listed_on_portal: boolean;
      expires_at: Date;
      created_at: Date;
    }>(
      `SELECT
         id,
         status,
         organization_id,
         submission_count,
         max_submissions,
         max_size_bytes,
         listed_on_portal,
         expires_at,
         created_at
       FROM dropboxes
       WHERE id = $1
       LIMIT 1`,
      [targetId],
    );
    const row = res.rows[0];
    if (!row) {
      return {
        found: false,
        target_kind: targetKind,
        target_id: targetId,
        open_report_count: openReportCount,
      };
    }
    return {
      found: true,
      target_kind: "dropbox",
      target_id: row.id,
      status: row.status,
      is_organization_dropbox: row.organization_id !== null,
      submission_count: row.submission_count,
      max_submissions: row.max_submissions,
      max_size_bytes: Number(row.max_size_bytes),
      listed_on_portal: row.listed_on_portal,
      expires_at: row.expires_at.toISOString(),
      created_at: row.created_at.toISOString(),
      open_report_count: openReportCount,
    };
  }

  const res = await query<{
    id: string;
    status: string;
    organization_id: string | null;
    pin_required: boolean;
    active_item_count: number;
    max_items: number;
    used_bytes: string;
    max_total_bytes: string;
    storage_org_id: string | null;
    burned_at: Date | null;
    storage_purged_at: Date | null;
    expires_at: Date;
    created_at: Date;
  }>(
    `SELECT
       er.id,
       er.status,
       er.organization_id,
       er.pin_required,
       (
         SELECT COUNT(*)::int
         FROM room_items ri
         WHERE ri.room_id = er.id
           AND ri.status = 'active'
       ) AS active_item_count,
       er.max_items,
       er.used_bytes,
       er.max_total_bytes,
       er.storage_org_id,
       er.burned_at,
       er.storage_purged_at,
       er.expires_at,
       er.created_at
     FROM exchange_rooms er
     WHERE er.id = $1
     LIMIT 1`,
    [targetId],
  );
  const row = res.rows[0];
  if (!row) {
    return {
      found: false,
      target_kind: targetKind,
      target_id: targetId,
      open_report_count: openReportCount,
    };
  }
  return {
    found: true,
    target_kind: "room",
    target_id: row.id,
    status: row.status,
    is_organization_room: row.organization_id !== null,
    pin_required: row.pin_required,
    active_item_count: row.active_item_count,
    max_items: row.max_items,
    used_bytes: Number(row.used_bytes),
    max_total_bytes: Number(row.max_total_bytes),
    has_byos_storage: row.storage_org_id !== null,
    burned_at: row.burned_at ? row.burned_at.toISOString() : null,
    storage_purged_at: row.storage_purged_at
      ? row.storage_purged_at.toISOString()
      : null,
    expires_at: row.expires_at.toISOString(),
    created_at: row.created_at.toISOString(),
    open_report_count: openReportCount,
  };
}

export interface OperatorTakedownResult {
  readonly ok: true;
  readonly target_kind: AbuseTargetKind;
  readonly target_id: string;
  readonly resource_found: boolean;
  readonly previous_status: string | null;
  readonly new_status: string | null;
  readonly storage_purged: boolean;
  readonly reports_actioned: number;
}

/**
 * Executes an emergency metadata-only Burn / Takedown by `(targetKind, targetId)`,
 * marks any linked open abuse reports as `actioned`, and writes an immutable
 * `operator.resource_takedown` entry into `governance_audit_events`.
 */
export async function executeOperatorTakedown(params: {
  targetKind: AbuseTargetKind;
  targetId: string;
  reason: string;
  operatorUserId: string;
  ipHash: string;
  origin: string;
}): Promise<OperatorTakedownResult> {
  const { targetKind, targetId, reason, operatorUserId, ipHash, origin } = params;

  if (targetKind === "transfer") {
    const existing = await query<{
      id: string;
      sender_id: string | null;
      recipient_id: string | null;
      direction: string;
      organization_id: string | null;
      storage_org_id: string | null;
      status: string;
      storage_purged_at: Date | null;
    }>(
      `SELECT
         t.id,
         t.sender_id,
         t.recipient_id,
         t.direction,
         d.organization_id,
         t.storage_org_id,
         t.status,
         t.storage_purged_at
       FROM transfers t
       LEFT JOIN dropboxes d ON d.id = t.dropbox_id
       WHERE t.id = $1
       LIMIT 1`,
      [targetId],
    );
    const row = existing.rows[0];

    let storagePurged = false;
    let notifySenderId: string | null = null;

    if (row) {
      await query(
        `UPDATE transfers
         SET status = 'burned',
             server_key_share = NULL,
             burn_grace_until = NULL,
             reminder_email = NULL,
             reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
         WHERE id = $1`,
        [row.id],
      );

      if (row.storage_purged_at === null) {
        try {
          await deleteTransferPrefixObjects(row.id, row.storage_org_id);
          storagePurged = true;
        } catch {
          // Leave storage_purged_at NULL so reaper.sweep retries cleanup while link access is dead.
          storagePurged = false;
        }
      } else {
        storagePurged = true;
      }

      if (row.status !== "burned" && row.sender_id) {
        notifySenderId = row.sender_id;
      }
    }

    const actionedCount = await withTransaction(async (client) => {
      if (row) {
        if (storagePurged) {
          await client.query(
            `UPDATE transfers
             SET storage_purged_at = COALESCE(storage_purged_at, NOW()),
                 burn_grace_until = NULL,
                 server_key_share = NULL
             WHERE id = $1`,
            [row.id],
          );
        }

        await client.query(`DELETE FROM transfer_chunks WHERE transfer_id = $1`, [
          row.id,
        ]);
        await client.query(`DELETE FROM transfer_otps WHERE transfer_id = $1`, [
          row.id,
        ]);
        await client.query(
          `DELETE FROM transfer_key_envelopes WHERE transfer_id = $1`,
          [row.id],
        );
        await client.query(
          `DELETE FROM transfer_acknowledgements WHERE transfer_id = $1`,
          [row.id],
        );
        await client.query(
          `DELETE FROM quorum_ceremonies WHERE transfer_id = $1`,
          [row.id],
        );

        if (row.status !== "burned") {
          await insertAuditEvent(client, {
            transferId: row.id,
            actorUserId: operatorUserId,
            eventType: "burned_manual",
            ipHash,
          });

          await enqueueWebhookEvent(client, {
            userId: row.sender_id ?? row.recipient_id,
            organizationId: row.organization_id,
            eventType: "transfer.burned",
            data: {
              transfer_id: row.id,
              direction: row.direction,
              reason: "operator_takedown",
            },
          });
        }
      }

      const reportsRes = await client.query<{ id: string }>(
        `UPDATE abuse_reports
         SET status = 'actioned',
             resolution_note = $2,
             reviewed_by_user_id = $3,
             reviewed_at = NOW()
         WHERE target_kind = 'transfer'
           AND target_id = $1
           AND status = 'open'
         RETURNING id`,
        [targetId, reason, operatorUserId],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: operatorUserId,
        actorUserId: operatorUserId,
        eventType: "operator.resource_takedown",
        targetId,
        metadata: {
          target_kind: "transfer",
          resource_found: Boolean(row),
          previous_status: row?.status ?? null,
          new_status: row ? "burned" : null,
          storage_purged: storagePurged,
          reports_actioned: reportsRes.rowCount ?? 0,
        },
        ipHash,
      });

      return reportsRes.rowCount ?? 0;
    });

    if (notifySenderId) {
      dispatchTransferBurnedNotification({
        origin,
        senderId: notifySenderId,
        transferId: targetId,
        reason: "operator_takedown",
      });
    }

    return {
      ok: true,
      target_kind: "transfer",
      target_id: targetId,
      resource_found: Boolean(row),
      previous_status: row?.status ?? null,
      new_status: row ? "burned" : null,
      storage_purged: storagePurged,
      reports_actioned: actionedCount,
    };
  }

  if (targetKind === "dropbox") {
    const result = await withTransaction(async (client) => {
      const preRes = await client.query<{
        id: string;
        status: string;
        owner_id: string;
        organization_id: string | null;
      }>(
        `SELECT id, status, owner_id, organization_id
         FROM dropboxes
         WHERE id = $1
         FOR UPDATE`,
        [targetId],
      );
      const pre = preRes.rows[0];

      if (pre) {
        await client.query(
          `UPDATE dropboxes
           SET status = 'closed',
               listed_on_portal = FALSE,
               reminder_email = NULL,
               reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
           WHERE id = $1`,
          [pre.id],
        );

        await client.query(
          `UPDATE dropbox_reminder_schedules
           SET status = 'cancelled',
               cancelled_at = COALESCE(cancelled_at, NOW())
           WHERE dropbox_id = $1
             AND status = 'pending'`,
          [pre.id],
        );

        await insertGovernanceAuditEvent(client, {
          scopeType: pre.organization_id ? "org" : "user",
          scopeId: pre.organization_id ?? pre.owner_id,
          actorUserId: operatorUserId,
          eventType: "dropbox.closed",
          targetId: pre.id,
          metadata: { reason: "operator_takedown" },
          ipHash,
        });
      }

      const reportsRes = await client.query<{ id: string }>(
        `UPDATE abuse_reports
         SET status = 'actioned',
             resolution_note = $2,
             reviewed_by_user_id = $3,
             reviewed_at = NOW()
         WHERE target_kind = 'dropbox'
           AND target_id = $1
           AND status = 'open'
         RETURNING id`,
        [targetId, reason, operatorUserId],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: operatorUserId,
        actorUserId: operatorUserId,
        eventType: "operator.resource_takedown",
        targetId,
        metadata: {
          target_kind: "dropbox",
          resource_found: Boolean(pre),
          previous_status: pre?.status ?? null,
          new_status: pre ? "closed" : null,
          reports_actioned: reportsRes.rowCount ?? 0,
        },
        ipHash,
      });

      return {
        found: Boolean(pre),
        previousStatus: pre?.status ?? null,
        reportsActioned: reportsRes.rowCount ?? 0,
      };
    });

    return {
      ok: true,
      target_kind: "dropbox",
      target_id: targetId,
      resource_found: result.found,
      previous_status: result.previousStatus,
      new_status: result.found ? "closed" : null,
      storage_purged: false,
      reports_actioned: result.reportsActioned,
    };
  }

  // targetKind === "room"
  const roomPre = await query<{
    id: string;
    status: string;
    storage_purged_at: Date | null;
  }>(
    `SELECT id, status, storage_purged_at
     FROM exchange_rooms
     WHERE id = $1
     LIMIT 1`,
    [targetId],
  );
  const existingRoom = roomPre.rows[0];
  let roomPurged = Boolean(existingRoom?.storage_purged_at);

  if (existingRoom && (!roomPurged || existingRoom.status !== "burned")) {
    try {
      await burnAndPurgeRoom({
        roomId: existingRoom.id,
        actorUserId: operatorUserId,
        reason: "operator_takedown",
        ipHash,
      });
      roomPurged = true;
    } catch {
      await query(
        `UPDATE exchange_rooms
         SET status = 'burned',
             burned_at = COALESCE(burned_at, NOW()),
             encrypted_room_meta = $2
         WHERE id = $1`,
        [existingRoom.id, Buffer.alloc(0)],
      );
      roomPurged = false;
    }
  }

  const reportsActioned = await withTransaction(async (client) => {
    const reportsRes = await client.query<{ id: string }>(
      `UPDATE abuse_reports
       SET status = 'actioned',
           resolution_note = $2,
           reviewed_by_user_id = $3,
           reviewed_at = NOW()
       WHERE target_kind = 'room'
         AND target_id = $1
         AND status = 'open'
       RETURNING id`,
      [targetId, reason, operatorUserId],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.resource_takedown",
      targetId,
      metadata: {
        target_kind: "room",
        resource_found: Boolean(existingRoom),
        previous_status: existingRoom?.status ?? null,
        new_status: existingRoom ? "burned" : null,
        storage_purged: roomPurged,
        reports_actioned: reportsRes.rowCount ?? 0,
      },
      ipHash,
    });

    return reportsRes.rowCount ?? 0;
  });

  return {
    ok: true,
    target_kind: "room",
    target_id: targetId,
    resource_found: Boolean(existingRoom),
    previous_status: existingRoom?.status ?? null,
    new_status: existingRoom ? "burned" : null,
    storage_purged: roomPurged,
    reports_actioned: reportsActioned,
  };
}

export class OperatorActionError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface UpdateSystemSettingsInput {
  maintenance_mode?: boolean;
  maintenance_scope?: MaintenanceScope;
  maintenance_message?: string | null;
  countdown_seconds?: number;
  maintenance_starts_at?: string | null;
  maintenance_ends_at?: string | null;
  maintenance_auto_end?: boolean;
  maintenance_warning_seconds?: number;
  maintenance_revoke_sessions?: boolean;
  signups_paused?: boolean;
  guest_uploads_paused?: boolean;
  workspace_writes_paused?: boolean;
  api_keys_paused?: boolean;
  non_critical_emails_paused?: boolean;
  pow_strict_mode?: boolean;
  show_public_pricing?: boolean;
  show_billing_interval_toggle?: boolean;
  beta_feedback_enabled?: boolean;
  access_codes_enabled?: boolean;
  early_access_requests_enabled?: boolean;
  signup_auto_code_enabled?: boolean;
  signup_auto_code_tier?: "pro" | "team";
  signup_auto_code_duration_days?: number;
  signup_auto_code_prefix?: string;
  signup_auto_code_audience?: SignupAutoCodeAudience;
  signup_auto_code_allowed_domains?: readonly string[];
  signup_auto_code_claim_window_days?: number | null;
  signup_auto_code_max_issued?: number | null;
  signup_auto_code_skip_org_invites?: boolean;
  announcement_banner?: string | null;
  announcement_level?: AnnouncementLevel;
  announcement_audience?: AnnouncementAudience;
  announcement_cta_label?: string | null;
  announcement_cta_href?: string | null;
  announcement_expires_at?: string | null;
}

export async function updateSystemSettingsAction(params: {
  input: UpdateSystemSettingsInput;
  operatorUserId: string;
  ipHash: string;
}): Promise<SystemSettings> {
  const { input, operatorUserId, ipHash } = params;

  const { updated, shouldRevokeImmediately } = await withTransaction(
    async (client) => {
      await client.query(
        `INSERT INTO system_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
      );

      const prevRes = await client.query<{
        maintenance_mode: boolean;
        maintenance_starts_at: Date | null;
        maintenance_ends_at: Date | null;
        maintenance_scope: string;
      }>(
        `SELECT
           maintenance_mode,
           maintenance_starts_at,
           maintenance_ends_at,
           maintenance_scope
         FROM system_settings
         WHERE id = 1
         FOR UPDATE`,
      );
      const prevRow = prevRes.rows[0];
      const wasMaintenance = Boolean(prevRow?.maintenance_mode);

      let setStartsAt = false;
      let nextStartsAtIso: string | null = null;
      let setEndsAt = false;
      let nextEndsAtIso: string | null = null;
      let setScope = false;
      let nextScope: MaintenanceScope | null = null;
      let setAutoEnd = false;
      let nextAutoEnd = false;
      let setRevokeFlag = false;
      let nextRevokeFlag = false;
      let resetRevokedAt = false;
      let maintenanceTransition: "scheduled" | "cancelled" | null = null;
      let countdownSecUsed: number | null = null;

      if (input.maintenance_mode === true && !wasMaintenance) {
        setStartsAt = true;
        if (input.maintenance_starts_at !== undefined) {
          nextStartsAtIso =
            input.maintenance_starts_at ?? new Date().toISOString();
        } else {
          const countdownSec =
            typeof input.countdown_seconds === "number"
              ? input.countdown_seconds
              : 30;
          countdownSecUsed = countdownSec;
          nextStartsAtIso =
            countdownSec > 0
              ? new Date(Date.now() + countdownSec * 1000).toISOString()
              : new Date().toISOString();
        }
        if (input.maintenance_ends_at !== undefined) {
          setEndsAt = true;
          nextEndsAtIso = input.maintenance_ends_at;
        }
        if (input.maintenance_scope !== undefined) {
          setScope = true;
          nextScope = input.maintenance_scope;
        }
        if (input.maintenance_auto_end !== undefined) {
          setAutoEnd = true;
          nextAutoEnd = input.maintenance_auto_end;
        }
        setRevokeFlag = true;
        nextRevokeFlag = Boolean(input.maintenance_revoke_sessions);
        resetRevokedAt = true;
        maintenanceTransition = "scheduled";
      } else if (input.maintenance_mode === false && wasMaintenance) {
        setStartsAt = true;
        nextStartsAtIso = null;
        setEndsAt = true;
        nextEndsAtIso = null;
        setScope = true;
        nextScope = "full";
        setAutoEnd = true;
        nextAutoEnd = false;
        setRevokeFlag = true;
        nextRevokeFlag = false;
        resetRevokedAt = true;
        maintenanceTransition = "cancelled";
      } else {
        if (input.maintenance_starts_at !== undefined) {
          setStartsAt = true;
          nextStartsAtIso = input.maintenance_starts_at;
        } else if (
          wasMaintenance &&
          typeof input.countdown_seconds === "number"
        ) {
          setStartsAt = true;
          countdownSecUsed = input.countdown_seconds;
          nextStartsAtIso =
            input.countdown_seconds > 0
              ? new Date(Date.now() + input.countdown_seconds * 1000).toISOString()
              : new Date().toISOString();
        }
        if (input.maintenance_ends_at !== undefined) {
          setEndsAt = true;
          nextEndsAtIso = input.maintenance_ends_at;
        }
        if (input.maintenance_scope !== undefined) {
          setScope = true;
          nextScope = input.maintenance_scope;
        }
        if (input.maintenance_auto_end !== undefined) {
          setAutoEnd = true;
          nextAutoEnd = input.maintenance_auto_end;
        }
        if (wasMaintenance && input.maintenance_revoke_sessions !== undefined) {
          setRevokeFlag = true;
          nextRevokeFlag = Boolean(input.maintenance_revoke_sessions);
        }
      }

      const effectiveStartsIso = setStartsAt
        ? nextStartsAtIso
        : prevRow?.maintenance_starts_at
          ? prevRow.maintenance_starts_at.toISOString()
          : null;
      const effectiveEndsIso = setEndsAt
        ? nextEndsAtIso
        : prevRow?.maintenance_ends_at
          ? prevRow.maintenance_ends_at.toISOString()
          : null;

      if (
        effectiveStartsIso &&
        effectiveEndsIso &&
        Date.parse(effectiveEndsIso) <= Date.parse(effectiveStartsIso)
      ) {
        throw new OperatorActionError(
          400,
          "Maintenance end time must be after start time.",
        );
      }

      const setMaintenanceMsg = input.maintenance_message !== undefined;
      const setAnnouncementBanner = input.announcement_banner !== undefined;
      const setAnnouncementCtaLabel = input.announcement_cta_label !== undefined;
      const setAnnouncementCtaHref = input.announcement_cta_href !== undefined;
      const setAnnouncementExpiresAt = input.announcement_expires_at !== undefined;
      const setSignupClaimWindow =
        input.signup_auto_code_claim_window_days !== undefined;
      const setSignupMaxIssued =
        input.signup_auto_code_max_issued !== undefined;

      const res = await client.query<SystemSettingsRow>(
        `UPDATE system_settings
         SET maintenance_mode = COALESCE($1, maintenance_mode),
             maintenance_scope = CASE WHEN $15::boolean THEN $16 ELSE maintenance_scope END,
             maintenance_message = CASE WHEN $2::boolean THEN $3 ELSE maintenance_message END,
             maintenance_starts_at = CASE WHEN $10::boolean THEN $11::timestamptz ELSE maintenance_starts_at END,
             maintenance_ends_at = CASE WHEN $17::boolean THEN $18::timestamptz ELSE maintenance_ends_at END,
             maintenance_auto_end = CASE WHEN $19::boolean THEN $20::boolean ELSE maintenance_auto_end END,
             maintenance_warning_seconds = COALESCE($21, maintenance_warning_seconds),
             maintenance_revoke_sessions = CASE WHEN $12::boolean THEN $13::boolean ELSE maintenance_revoke_sessions END,
             maintenance_sessions_revoked_at = CASE WHEN $14::boolean THEN NULL ELSE maintenance_sessions_revoked_at END,
             signups_paused = COALESCE($4, signups_paused),
             guest_uploads_paused = COALESCE($5, guest_uploads_paused),
             workspace_writes_paused = COALESCE($22, workspace_writes_paused),
             api_keys_paused = COALESCE($23, api_keys_paused),
             non_critical_emails_paused = COALESCE($24, non_critical_emails_paused),
             pow_strict_mode = COALESCE($25, pow_strict_mode),
             show_public_pricing = COALESCE($33, show_public_pricing),
             show_billing_interval_toggle = COALESCE($34, show_billing_interval_toggle),
             beta_feedback_enabled = COALESCE($35, beta_feedback_enabled),
             access_codes_enabled = COALESCE($36, access_codes_enabled),
             early_access_requests_enabled = COALESCE($37, early_access_requests_enabled),
             signup_auto_code_enabled = COALESCE($38, signup_auto_code_enabled),
             signup_auto_code_tier = COALESCE($39, signup_auto_code_tier),
             signup_auto_code_duration_days = COALESCE($40, signup_auto_code_duration_days),
             signup_auto_code_prefix = COALESCE($41, signup_auto_code_prefix),
             signup_auto_code_audience = COALESCE($42, signup_auto_code_audience),
             signup_auto_code_allowed_domains = COALESCE($43::text[], signup_auto_code_allowed_domains),
             signup_auto_code_claim_window_days = CASE WHEN $44::boolean THEN $45::integer ELSE signup_auto_code_claim_window_days END,
             signup_auto_code_max_issued = CASE WHEN $46::boolean THEN $47::integer ELSE signup_auto_code_max_issued END,
             signup_auto_code_skip_org_invites = COALESCE($48, signup_auto_code_skip_org_invites),
             announcement_banner = CASE WHEN $6::boolean THEN $7 ELSE announcement_banner END,
             announcement_level = COALESCE($8, announcement_level),
             announcement_audience = COALESCE($26, announcement_audience),
             announcement_cta_label = CASE WHEN $27::boolean THEN $28 ELSE announcement_cta_label END,
             announcement_cta_href = CASE WHEN $29::boolean THEN $30 ELSE announcement_cta_href END,
             announcement_expires_at = CASE WHEN $31::boolean THEN $32::timestamptz ELSE announcement_expires_at END,
             updated_by_user_id = $9,
             updated_at = NOW()
         WHERE id = 1
         RETURNING ${SYSTEM_SETTINGS_COLUMNS_SQL}`,
        [
          input.maintenance_mode ?? null,
          setMaintenanceMsg,
          input.maintenance_message ?? null,
          input.signups_paused ?? null,
          input.guest_uploads_paused ?? null,
          setAnnouncementBanner,
          input.announcement_banner ?? null,
          input.announcement_level ?? null,
          operatorUserId,
          setStartsAt,
          nextStartsAtIso,
          setRevokeFlag,
          nextRevokeFlag,
          resetRevokedAt,
          setScope,
          nextScope,
          setEndsAt,
          nextEndsAtIso,
          setAutoEnd,
          nextAutoEnd,
          input.maintenance_warning_seconds ?? null,
          input.workspace_writes_paused ?? null,
          input.api_keys_paused ?? null,
          input.non_critical_emails_paused ?? null,
          input.pow_strict_mode ?? null,
          input.announcement_audience ?? null,
          setAnnouncementCtaLabel,
          input.announcement_cta_label ?? null,
          setAnnouncementCtaHref,
          input.announcement_cta_href ?? null,
          setAnnouncementExpiresAt,
          input.announcement_expires_at ?? null,
          input.show_public_pricing ?? null,
          input.show_billing_interval_toggle ?? null,
          input.beta_feedback_enabled ?? null,
          input.access_codes_enabled ?? null,
          input.early_access_requests_enabled ?? null,
          input.signup_auto_code_enabled ?? null,
          input.signup_auto_code_tier ?? null,
          input.signup_auto_code_duration_days ?? null,
          input.signup_auto_code_prefix ?? null,
          input.signup_auto_code_audience ?? null,
          input.signup_auto_code_allowed_domains !== undefined
            ? [...input.signup_auto_code_allowed_domains]
            : null,
          setSignupClaimWindow,
          input.signup_auto_code_claim_window_days ?? null,
          setSignupMaxIssued,
          input.signup_auto_code_max_issued ?? null,
          input.signup_auto_code_skip_org_invites ?? null,
        ],
      );

      const mapped = mapSystemSettingsRow(res.rows[0]!);

      if (maintenanceTransition === "scheduled") {
        await insertGovernanceAuditEvent(client, {
          scopeType: "user",
          scopeId: operatorUserId,
          actorUserId: operatorUserId,
          eventType: "operator.maintenance_scheduled",
          targetId: "system_settings:1",
          metadata: {
            countdown_seconds: countdownSecUsed,
            maintenance_scope: mapped.maintenanceScope,
            maintenance_starts_at: mapped.maintenanceStartsAt,
            maintenance_ends_at: mapped.maintenanceEndsAt,
            maintenance_auto_end: mapped.maintenanceAutoEnd,
            maintenance_warning_seconds: mapped.maintenanceWarningSeconds,
            maintenance_revoke_sessions: mapped.maintenanceRevokeSessions,
          },
          ipHash,
        });
      } else if (maintenanceTransition === "cancelled") {
        await insertGovernanceAuditEvent(client, {
          scopeType: "user",
          scopeId: operatorUserId,
          actorUserId: operatorUserId,
          eventType: "operator.maintenance_cancelled",
          targetId: "system_settings:1",
          metadata: {},
          ipHash,
        });
      } else {
        await insertGovernanceAuditEvent(client, {
          scopeType: "user",
          scopeId: operatorUserId,
          actorUserId: operatorUserId,
          eventType: "operator.settings_updated",
          targetId: "system_settings:1",
          metadata: {
            maintenance_mode: mapped.maintenanceMode,
            maintenance_scope: mapped.maintenanceScope,
            maintenance_starts_at: mapped.maintenanceStartsAt,
            maintenance_ends_at: mapped.maintenanceEndsAt,
            signups_paused: mapped.signupsPaused,
            guest_uploads_paused: mapped.guestUploadsPaused,
            workspace_writes_paused: mapped.workspaceWritesPaused,
            api_keys_paused: mapped.apiKeysPaused,
            non_critical_emails_paused: mapped.nonCriticalEmailsPaused,
            pow_strict_mode: mapped.powStrictMode,
            show_public_pricing: mapped.showPublicPricing,
            show_billing_interval_toggle: mapped.showBillingIntervalToggle,
            beta_feedback_enabled: mapped.betaFeedbackEnabled,
            access_codes_enabled: mapped.accessCodesEnabled,
            early_access_requests_enabled: mapped.earlyAccessRequestsEnabled,
            signup_auto_code_enabled: mapped.signupAutoCodeEnabled,
            signup_auto_code_tier: mapped.signupAutoCodeTier,
            signup_auto_code_duration_days: mapped.signupAutoCodeDurationDays,
            signup_auto_code_audience: mapped.signupAutoCodeAudience,
            has_announcement: Boolean(mapped.announcementBanner),
            announcement_level: mapped.announcementLevel,
            announcement_audience: mapped.announcementAudience,
          },
          ipHash,
        });
      }

      const revokeNow =
        mapped.maintenanceMode &&
        mapped.maintenanceRevokeSessions &&
        !mapped.maintenanceSessionsRevokedAt &&
        (!mapped.maintenanceStartsAt ||
          Date.parse(mapped.maintenanceStartsAt) <= Date.now());

      return { updated: mapped, shouldRevokeImmediately: revokeNow };
    },
  );

  invalidateSystemSettingsCache();

  if (shouldRevokeImmediately) {
    await revokeNonOperatorSessionsForMaintenance();
    return getSystemSettings();
  }

  return updated;
}

/**
 * Standalone incident-response action to revoke all non-operator sessions across the platform.
 * Verified allowlisted operator accounts and the acting operator are never disconnected.
 */
export async function revokeAllNonOperatorSessionsAction(params: {
  reason: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{ readonly revoked_count: number }> {
  const { reason, operatorUserId, ipHash } = params;
  const operatorEmails = Array.from(
    parseOperatorEmailAllowlist(process.env.OPERATOR_EMAILS),
  );

  const revokedCount = await withTransaction(async (client) => {
    const delRes = await client.query(
      `DELETE FROM sessions s
       USING users u
       WHERE u.id = s.user_id
         AND s.user_id <> $2::uuid
         AND NOT (
           u.email_verified_at IS NOT NULL
           AND LOWER(u.email) = ANY($1::text[])
         )`,
      [operatorEmails, operatorUserId],
    );
    const count = delRes.rowCount ?? 0;

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.sessions_revoked_global",
      targetId: "system_settings:1",
      metadata: {
        sessions_revoked: count,
        reason,
      },
      ipHash,
    });

    return count;
  });

  return { revoked_count: revokedCount };
}

export interface OperatorUserSummary {
  readonly id: string;
  readonly email: string;
  readonly plan_tier: PlanTier;
  readonly effective_plan_tier: PlanTier;
  readonly plan_override_tier: PlanTier | null;
  readonly plan_override_expires_at: string | null;
  readonly plan_override_note: string | null;
  readonly billing_customer_id: string | null;
  readonly billing_subscription_id: string | null;
  readonly email_verified_at: string | null;
  readonly suspended_at: string | null;
  readonly suspended_reason: string | null;
  readonly active_session_count: number;
  readonly active_transfer_count: number;
  readonly active_room_count: number;
  readonly active_storage_bytes: number;
  readonly totp_enabled: boolean;
  readonly signed_up_during_beta?: boolean;
  readonly feedback_count?: number;
  readonly is_operator?: boolean;
  readonly created_at: string;
}

export interface OperatorUsersListResult {
  readonly users: readonly OperatorUserSummary[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

interface OperatorUserQueryRow {
  id: string;
  email: string;
  plan_tier: string;
  plan_override_tier: string | null;
  plan_override_expires_at: Date | null;
  plan_override_note: string | null;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
  email_verified_at: Date | null;
  suspended_at: Date | null;
  suspended_reason: string | null;
  signed_up_during_beta?: boolean;
  feedback_count?: number;
  active_session_count: number;
  active_transfer_count: number;
  active_room_count: number;
  active_storage_bytes: string;
  totp_enabled: boolean;
  created_at: Date;
  total_count: number;
}

function mapOperatorUserRow(row: OperatorUserQueryRow): OperatorUserSummary {
  return {
    id: row.id,
    email: row.email,
    plan_tier: normalizePlanTier(row.plan_tier),
    effective_plan_tier: resolveEffectivePlanTier(
      row.plan_tier,
      row.plan_override_tier,
      row.plan_override_expires_at,
    ),
    plan_override_tier: row.plan_override_tier
      ? normalizePlanTier(row.plan_override_tier)
      : null,
    plan_override_expires_at: row.plan_override_expires_at
      ? row.plan_override_expires_at.toISOString()
      : null,
    plan_override_note: row.plan_override_note,
    billing_customer_id: row.billing_customer_id,
    billing_subscription_id: row.billing_subscription_id,
    email_verified_at: row.email_verified_at
      ? row.email_verified_at.toISOString()
      : null,
    suspended_at: row.suspended_at ? row.suspended_at.toISOString() : null,
    suspended_reason: row.suspended_reason,
    active_session_count: row.active_session_count,
    active_transfer_count: row.active_transfer_count,
    active_room_count: row.active_room_count,
    active_storage_bytes: Number(row.active_storage_bytes ?? 0),
    totp_enabled: Boolean(row.totp_enabled),
    signed_up_during_beta: Boolean(row.signed_up_during_beta),
    feedback_count: Number(row.feedback_count ?? 0),
    is_operator: isOperatorEmail(row.email),
    created_at: row.created_at.toISOString(),
  };
}

const OPERATOR_USER_ENRICHED_SELECT_SQL = `
  u.id,
  u.email,
  u.plan_tier,
  u.plan_override_tier,
  u.plan_override_expires_at,
  u.plan_override_note,
  u.billing_customer_id,
  u.billing_subscription_id,
  u.email_verified_at,
  u.suspended_at,
  u.suspended_reason,
  u.signed_up_during_beta,
  (
    SELECT COUNT(*)::int
    FROM beta_feedback_submissions bf
    WHERE bf.user_id = u.id
       OR (bf.reply_email IS NOT NULL AND LOWER(bf.reply_email) = LOWER(u.email))
  ) AS feedback_count,
  (
    SELECT COUNT(*)::int
    FROM sessions s
    WHERE s.user_id = u.id
      AND s.expires_at > NOW()
  ) AS active_session_count,
  (
    SELECT COUNT(*)::int
    FROM transfers t
    WHERE t.sender_id = u.id
      AND t.status IN ('pending', 'active')
      AND t.expires_at > NOW()
  ) AS active_transfer_count,
  (
    SELECT COUNT(*)::int
    FROM exchange_rooms er
    WHERE er.creator_user_id = u.id
      AND er.status = 'active'
      AND er.expires_at > NOW()
  ) AS active_room_count,
  (
    COALESCE(
      (
        SELECT SUM(t.total_size_bytes)
        FROM transfers t
        WHERE (t.sender_id = u.id OR t.recipient_id = u.id)
          AND t.status IN ('pending', 'active')
          AND t.storage_purged_at IS NULL
          AND t.expires_at > NOW()
      ),
      0
    ) +
    COALESCE(
      (
        SELECT SUM(er.used_bytes)
        FROM exchange_rooms er
        WHERE er.creator_user_id = u.id
          AND er.status = 'active'
          AND er.storage_purged_at IS NULL
          AND er.expires_at > NOW()
      ),
      0
    )
  )::bigint AS active_storage_bytes_num,
  EXISTS (
    SELECT 1
    FROM user_totp_mfa tm
    WHERE tm.user_id = u.id
      AND tm.enabled_at IS NOT NULL
  ) AS totp_enabled,
  u.created_at
`;

export async function listPinnedOperatorAccounts(): Promise<
  readonly OperatorUserSummary[]
> {
  const allowlist = Array.from(
    parseOperatorEmailAllowlist(process.env.OPERATOR_EMAILS),
  );
  if (allowlist.length === 0) {
    return [];
  }

  const res = await query<OperatorUserQueryRow>(
    `SELECT
       e.id,
       e.email,
       e.plan_tier,
       e.plan_override_tier,
       e.plan_override_expires_at,
       e.plan_override_note,
       e.billing_customer_id,
       e.billing_subscription_id,
       e.email_verified_at,
       e.suspended_at,
       e.suspended_reason,
       e.signed_up_during_beta,
       e.feedback_count,
       e.active_session_count,
       e.active_transfer_count,
       e.active_room_count,
       e.active_storage_bytes_num::text AS active_storage_bytes,
       e.totp_enabled,
       e.created_at,
       COUNT(*) OVER()::int AS total_count
     FROM (
       SELECT ${OPERATOR_USER_ENRICHED_SELECT_SQL}
       FROM users u
       WHERE LOWER(u.email) = ANY($1::text[])
     ) e
     ORDER BY LOWER(e.email) ASC`,
    [allowlist],
  );

  return res.rows.map(mapOperatorUserRow);
}

export type OperatorUserTagParam =
  | "all"
  | "beta"
  | "feedback"
  | "beta_feedback"
  | "override"
  | "mfa"
  | "active_senders";

export type OperatorUserSortParam =
  | "newest"
  | "oldest"
  | "most_feedback"
  | "most_transfers"
  | "most_storage";

export async function listOperatorUsers(params: {
  q?: string;
  plan?: "all" | PlanTier;
  status?: "all" | "active" | "suspended" | "unverified";
  tag?: OperatorUserTagParam;
  sort?: OperatorUserSortParam;
  excludeOperators?: boolean;
  limit?: number;
  offset?: number;
}): Promise<OperatorUsersListResult> {
  const q = params.q?.trim() ?? "";
  const plan = params.plan ?? "all";
  const status = params.status ?? "all";
  const tag = params.tag ?? "all";
  const sort = params.sort ?? "newest";
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const offset = Math.max(0, params.offset ?? 0);

  const conditions: string[] = [];
  const values: unknown[] = [];

  if (params.excludeOperators) {
    const allowlist = Array.from(
      parseOperatorEmailAllowlist(process.env.OPERATOR_EMAILS),
    );
    if (allowlist.length > 0) {
      values.push(allowlist);
      const idx = values.length;
      conditions.push(`NOT (LOWER(u.email) = ANY($${idx}::text[]))`);
    }
  }

  if (q.length > 0) {
    values.push(`%${q}%`);
    const idx = values.length;
    conditions.push(`(u.email ILIKE $${idx} OR u.id::text ILIKE $${idx})`);
  }

  if (plan !== "all") {
    values.push(plan);
    const idx = values.length;
    conditions.push(
      `(CASE
         WHEN u.plan_override_tier IS NOT NULL
           AND (u.plan_override_expires_at IS NULL OR u.plan_override_expires_at > NOW())
         THEN u.plan_override_tier
         ELSE u.plan_tier
       END) = $${idx}`,
    );
  }

  if (status === "active") {
    conditions.push(`u.suspended_at IS NULL AND u.email_verified_at IS NOT NULL`);
  } else if (status === "suspended") {
    conditions.push(`u.suspended_at IS NOT NULL`);
  } else if (status === "unverified") {
    conditions.push(`u.suspended_at IS NULL AND u.email_verified_at IS NULL`);
  }

  const hasFeedbackSql = `EXISTS (
    SELECT 1
    FROM beta_feedback_submissions bf
    WHERE bf.user_id = u.id
       OR (bf.reply_email IS NOT NULL AND LOWER(bf.reply_email) = LOWER(u.email))
  )`;
  const hasOverrideSql = `(u.plan_override_tier IS NOT NULL AND (u.plan_override_expires_at IS NULL OR u.plan_override_expires_at > NOW()))`;
  const hasMfaSql = `EXISTS (
    SELECT 1
    FROM user_totp_mfa tm
    WHERE tm.user_id = u.id
      AND tm.enabled_at IS NOT NULL
  )`;
  const hasActiveSenderSql = `EXISTS (
    SELECT 1
    FROM transfers t
    WHERE t.sender_id = u.id
      AND t.status IN ('pending', 'active')
      AND t.expires_at > NOW()
  )`;

  if (tag === "beta") {
    conditions.push(`u.signed_up_during_beta = TRUE`);
  } else if (tag === "feedback") {
    conditions.push(hasFeedbackSql);
  } else if (tag === "beta_feedback") {
    conditions.push(`u.signed_up_during_beta = TRUE`);
    conditions.push(hasFeedbackSql);
  } else if (tag === "override") {
    conditions.push(hasOverrideSql);
  } else if (tag === "mfa") {
    conditions.push(hasMfaSql);
  } else if (tag === "active_senders") {
    conditions.push(hasActiveSenderSql);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const orderByClause =
    sort === "oldest"
      ? `e.created_at ASC`
      : sort === "most_feedback"
        ? `e.feedback_count DESC, e.created_at DESC`
        : sort === "most_transfers"
          ? `e.active_transfer_count DESC, e.created_at DESC`
          : sort === "most_storage"
            ? `e.active_storage_bytes_num DESC, e.created_at DESC`
            : `e.created_at DESC`;

  values.push(limit, offset);
  const limitIdx = values.length - 1;
  const offsetIdx = values.length;

  const res = await query<OperatorUserQueryRow>(
    `WITH enriched AS (
       SELECT ${OPERATOR_USER_ENRICHED_SELECT_SQL}
       FROM users u
       ${whereClause}
     )
     SELECT
       e.id,
       e.email,
       e.plan_tier,
       e.plan_override_tier,
       e.plan_override_expires_at,
       e.plan_override_note,
       e.billing_customer_id,
       e.billing_subscription_id,
       e.email_verified_at,
       e.suspended_at,
       e.suspended_reason,
       e.signed_up_during_beta,
       e.feedback_count,
       e.active_session_count,
       e.active_transfer_count,
       e.active_room_count,
       e.active_storage_bytes_num::text AS active_storage_bytes,
       e.totp_enabled,
       e.created_at,
       COUNT(*) OVER()::int AS total_count
     FROM enriched e
     ORDER BY ${orderByClause}
     LIMIT $${limitIdx}
     OFFSET $${offsetIdx}`,
    values,
  );

  const total = res.rows[0]?.total_count ?? 0;

  return {
    users: res.rows.map(mapOperatorUserRow),
    total,
    limit,
    offset,
  };
}

export async function verifyOperatorUserEmail(params: {
  targetUserId: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{ id: string; email: string; email_verified_at: string }> {
  return withTransaction(async (client) => {
    const checkRes = await client.query<{
      id: string;
      email: string;
    }>(
      `SELECT id, email
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [params.targetUserId],
    );
    const target = checkRes.rows[0];
    if (!target) {
      throw new OperatorActionError(404, "User not found.");
    }
    if (isOperatorEmail(target.email)) {
      throw new OperatorActionError(
        403,
        "Operator accounts must verify their email via the inbox verification link.",
      );
    }

    const res = await client.query<{
      id: string;
      email: string;
      email_verified_at: Date;
    }>(
      `UPDATE users
       SET email_verified_at = COALESCE(email_verified_at, NOW()),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, email, email_verified_at`,
      [params.targetUserId],
    );
    const row = res.rows[0]!;

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.user_verified",
      targetId: row.id,
      metadata: { target_user_id: row.id },
      ipHash: params.ipHash,
    });

    return {
      id: row.id,
      email: row.email,
      email_verified_at: row.email_verified_at.toISOString(),
    };
  });
}

export async function setOperatorUserPlanOverride(params: {
  targetUserId: string;
  tier: PlanTier | null;
  expiresAt: string | null;
  note: string | null;
  operatorUserId: string;
  ipHash: string;
}): Promise<{
  id: string;
  email: string;
  plan_tier: PlanTier;
  effective_plan_tier: PlanTier;
  plan_override_tier: PlanTier | null;
  plan_override_expires_at: string | null;
  plan_override_note: string | null;
}> {
  const { targetUserId, tier, expiresAt, note, operatorUserId, ipHash } =
    params;

  return withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      email: string;
      plan_tier: string;
      plan_override_tier: string | null;
      plan_override_expires_at: Date | null;
      plan_override_note: string | null;
    }>(
      `UPDATE users
       SET plan_override_tier = $2,
           plan_override_expires_at = CASE WHEN $2::text IS NULL THEN NULL ELSE $3::timestamptz END,
           plan_override_note = CASE WHEN $2::text IS NULL THEN NULL ELSE $4 END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         email,
         plan_tier,
         plan_override_tier,
         plan_override_expires_at,
         plan_override_note`,
      [targetUserId, tier, expiresAt, note],
    );
    const row = res.rows[0];
    if (!row) {
      throw new OperatorActionError(404, "User not found.");
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.user_plan_overridden",
      targetId: row.id,
      metadata: {
        override_tier: row.plan_override_tier,
        expires_at: row.plan_override_expires_at
          ? row.plan_override_expires_at.toISOString()
          : null,
        has_note: Boolean(row.plan_override_note),
      },
      ipHash,
    });

    return {
      id: row.id,
      email: row.email,
      plan_tier: normalizePlanTier(row.plan_tier),
      effective_plan_tier: resolveEffectivePlanTier(
        row.plan_tier,
        row.plan_override_tier,
        row.plan_override_expires_at,
      ),
      plan_override_tier: row.plan_override_tier
        ? normalizePlanTier(row.plan_override_tier)
        : null,
      plan_override_expires_at: row.plan_override_expires_at
        ? row.plan_override_expires_at.toISOString()
        : null,
      plan_override_note: row.plan_override_note,
    };
  });
}

export async function revokeOperatorUserSessions(params: {
  targetUserId: string;
  currentSessionId: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{ id: string; email: string; revoked_count: number }> {
  const { targetUserId, currentSessionId, operatorUserId, ipHash } = params;

  return withTransaction(async (client) => {
    const userRes = await client.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE id = $1 LIMIT 1`,
      [targetUserId],
    );
    const userRow = userRes.rows[0];
    if (!userRow) {
      throw new OperatorActionError(404, "User not found.");
    }
    if (targetUserId !== operatorUserId && isOperatorEmail(userRow.email)) {
      throw new OperatorActionError(
        403,
        "Operator admin accounts cannot have sessions revoked via this console.",
      );
    }

    const delRes =
      targetUserId === operatorUserId
        ? await client.query(
            `DELETE FROM sessions WHERE user_id = $1 AND id <> $2`,
            [targetUserId, currentSessionId],
          )
        : await client.query(`DELETE FROM sessions WHERE user_id = $1`, [
            targetUserId,
          ]);

    const revokedCount = delRes.rowCount ?? 0;

    const revokedKeysRes = await client.query<{ id: string }>(
      `UPDATE api_keys
       SET revoked_at = NOW()
       WHERE user_id = $1
         AND revoked_at IS NULL
       RETURNING id`,
      [targetUserId],
    );
    const revokedApiKeys = revokedKeysRes.rowCount ?? 0;

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.user_sessions_revoked",
      targetId: targetUserId,
      metadata: {
        revoked_count: revokedCount,
        revoked_api_keys: revokedApiKeys,
        kept_current_session: targetUserId === operatorUserId,
      },
      ipHash,
    });

    return { id: targetUserId, email: userRow.email, revoked_count: revokedCount };
  });
}

export async function suspendOperatorUser(params: {
  targetUserId: string;
  reason: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{
  id: string;
  email: string;
  suspended_at: string;
  suspended_reason: string;
}> {
  const { targetUserId, reason, operatorUserId, ipHash } = params;

  if (targetUserId === operatorUserId) {
    throw new OperatorActionError(
      400,
      "Operators cannot suspend their own account.",
    );
  }

  return withTransaction(async (client) => {
    const targetRes = await client.query<{ id: string; email: string }>(
      `SELECT id, email
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [targetUserId],
    );
    const target = targetRes.rows[0];
    if (!target) {
      throw new OperatorActionError(404, "User not found.");
    }
    if (isOperatorEmail(target.email)) {
      throw new OperatorActionError(
        403,
        "Operator admin accounts cannot be suspended.",
      );
    }

    const res = await client.query<{
      id: string;
      suspended_at: Date;
      suspended_reason: string;
    }>(
      `UPDATE users
       SET suspended_at = COALESCE(suspended_at, NOW()),
           suspended_reason = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, suspended_at, suspended_reason`,
      [targetUserId, reason],
    );
    const row = res.rows[0]!;

    const [sessDel, keyRevoke] = await Promise.all([
      client.query(`DELETE FROM sessions WHERE user_id = $1`, [targetUserId]),
      client.query(
        `UPDATE api_keys
         SET revoked_at = NOW()
         WHERE user_id = $1
           AND revoked_at IS NULL`,
        [targetUserId],
      ),
    ]);

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.user_suspended",
      targetId: row.id,
      metadata: {
        reason: row.suspended_reason,
        sessions_revoked: sessDel.rowCount ?? 0,
        api_keys_revoked: keyRevoke.rowCount ?? 0,
      },
      ipHash,
    });

    return {
      id: row.id,
      email: target.email,
      suspended_at: row.suspended_at.toISOString(),
      suspended_reason: row.suspended_reason,
    };
  });
}

export async function resetOperatorUserTotpMfa(params: {
  targetUserId: string;
  reason: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{
  id: string;
  verifiedEmail: string | null;
  revokedSessions: number;
  revokedApiKeys: number;
}> {
  const { targetUserId, reason, operatorUserId, ipHash } = params;

  if (targetUserId === operatorUserId) {
    throw new OperatorActionError(
      400,
      "Operators cannot reset MFA on their own account via this console.",
    );
  }

  return withTransaction(async (client) => {
    const userRes = await client.query<{
      id: string;
      email: string;
      email_verified_at: Date | null;
    }>(
      `SELECT id, email, email_verified_at
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [targetUserId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new OperatorActionError(404, "User not found.");
    }
    if (isOperatorEmail(user.email)) {
      throw new OperatorActionError(
        403,
        "Operator admin accounts cannot have MFA reset via this console.",
      );
    }

    const totpRes = await client.query<{ enabled_at: Date | null }>(
      `SELECT enabled_at
       FROM user_totp_mfa
       WHERE user_id = $1
       FOR UPDATE`,
      [targetUserId],
    );
    if (!totpRes.rows[0]?.enabled_at) {
      throw new OperatorActionError(
        409,
        "Authenticator app MFA is not active on this account.",
      );
    }

    await client.query(`DELETE FROM user_totp_backup_codes WHERE user_id = $1`, [
      targetUserId,
    ]);
    await client.query(`DELETE FROM mfa_login_challenges WHERE user_id = $1`, [
      targetUserId,
    ]);
    await client.query(`DELETE FROM user_totp_mfa WHERE user_id = $1`, [
      targetUserId,
    ]);

    const [sessDel, keyRevoke] = await Promise.all([
      client.query(`DELETE FROM sessions WHERE user_id = $1`, [targetUserId]),
      client.query(
        `UPDATE api_keys
         SET revoked_at = NOW()
         WHERE user_id = $1
           AND revoked_at IS NULL`,
        [targetUserId],
      ),
    ]);

    const revokedSessions = sessDel.rowCount ?? 0;
    const revokedApiKeys = keyRevoke.rowCount ?? 0;

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.user_totp_reset",
      targetId: targetUserId,
      metadata: {
        reason,
        revoked_sessions: revokedSessions,
        revoked_api_keys: revokedApiKeys,
      },
      ipHash,
    });

    return {
      id: user.id,
      verifiedEmail: user.email_verified_at ? user.email : null,
      revokedSessions,
      revokedApiKeys,
    };
  });
}

export async function unsuspendOperatorUser(params: {
  targetUserId: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{ id: string; email: string; suspended_at: null }> {
  const { targetUserId, operatorUserId, ipHash } = params;

  return withTransaction(async (client) => {
    const res = await client.query<{ id: string; email: string }>(
      `UPDATE users
       SET suspended_at = NULL,
           suspended_reason = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, email`,
      [targetUserId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new OperatorActionError(404, "User not found.");
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.user_unsuspended",
      targetId: targetUserId,
      metadata: { target_user_id: targetUserId },
      ipHash,
    });

    return { id: targetUserId, email: row.email, suspended_at: null };
  });
}

export async function deleteOperatorUser(params: {
  targetUserId: string;
  confirmEmail: string;
  reason: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{
  ok: true;
  deleted_user_id: string;
  deleted_email: string;
  purged_transfers: number;
  purged_rooms: number;
  closed_dropboxes: number;
}> {
  const { targetUserId, confirmEmail, reason, operatorUserId, ipHash } = params;

  if (targetUserId === operatorUserId) {
    throw new OperatorActionError(
      400,
      "Operators cannot delete their own account.",
    );
  }

  const userRes = await query<{
    id: string;
    email: string;
    billing_subscription_id: string | null;
  }>(
    `SELECT id, email, billing_subscription_id
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [targetUserId],
  );
  const targetUser = userRes.rows[0];
  if (!targetUser) {
    throw new OperatorActionError(404, "User not found.");
  }
  if (isOperatorEmail(targetUser.email)) {
    throw new OperatorActionError(
      403,
      "Operator admin accounts cannot be deleted.",
    );
  }

  if (confirmEmail.trim().toLowerCase() !== targetUser.email.toLowerCase()) {
    throw new OperatorActionError(
      400,
      "Confirmation email does not match the selected user account.",
    );
  }

  if (targetUser.billing_subscription_id) {
    await cancelStripeSubscription(targetUser.billing_subscription_id).catch(
      () => undefined,
    );
  }

  // Identify sole-owned organizations that will cascade-delete when user is removed.
  const ownedOrgsRes = await query<{
    id: string;
    active_other_owner_count: number;
  }>(
    `SELECT
       o.id,
       (
         SELECT COUNT(*)::int
         FROM organization_members om2
         WHERE om2.organization_id = o.id
           AND om2.role = 'owner'
           AND om2.status = 'active'
           AND om2.user_id <> $1
       ) AS active_other_owner_count
     FROM organizations o
     JOIN organization_members om ON om.organization_id = o.id
     WHERE om.user_id = $1
       AND om.role = 'owner'
       AND om.status = 'active'`,
    [targetUserId],
  );
  const soleOwnedOrgIds = ownedOrgsRes.rows
    .filter((o) => o.active_other_owner_count === 0)
    .map((o) => o.id);

  // Gather all transfers and rooms owned personally OR owned by sole-owned orgs
  // to purge R2/S3 objects strictly before the Postgres transaction.
  const [transfersToPurgeRes, roomsToPurgeRes] = await Promise.all([
    query<{ id: string; storage_org_id: string | null }>(
      `SELECT t.id, t.storage_org_id
       FROM transfers t
       LEFT JOIN dropboxes d ON d.id = t.dropbox_id
       WHERE t.storage_purged_at IS NULL
         AND (
           (t.sender_id = $1 AND (t.dropbox_id IS NULL OR d.organization_id IS NULL OR d.organization_id = ANY($2::uuid[])))
           OR (t.sender_id IS NULL AND t.recipient_id = $1 AND d.owner_id = $1 AND (d.organization_id IS NULL OR d.organization_id = ANY($2::uuid[])))
           OR (t.storage_org_id = ANY($2::uuid[]))
           OR (d.organization_id = ANY($2::uuid[]))
         )`,
      [targetUserId, soleOwnedOrgIds],
    ),
    query<{ id: string; storage_org_id: string | null }>(
      `SELECT id, storage_org_id
       FROM exchange_rooms
       WHERE storage_purged_at IS NULL
         AND (
           (creator_user_id = $1 AND (organization_id IS NULL OR organization_id = ANY($2::uuid[])))
           OR organization_id = ANY($2::uuid[])
         )`,
      [targetUserId, soleOwnedOrgIds],
    ),
  ]);

  const purgedTransferIds = new Set<string>();
  for (const t of transfersToPurgeRes.rows) {
    const ok = await deleteTransferPrefixObjects(t.id, t.storage_org_id)
      .then(() => true)
      .catch(() => false);
    if (ok) purgedTransferIds.add(t.id);
  }
  const purgedRoomIds = new Set<string>();
  for (const r of roomsToPurgeRes.rows) {
    const ok = await deleteRoomPrefixObjects(r.id, r.storage_org_id)
      .then(() => true)
      .catch(() => false);
    if (ok) purgedRoomIds.add(r.id);
  }

  return withTransaction(async (client) => {
    // Reassign multi-owner org ownership and org-scoped resources before removing user.
    const survivingOrgsRes = await client.query<{
      id: string;
      owner_id: string;
    }>(
      `SELECT o.id, o.owner_id
       FROM organizations o
       WHERE o.owner_id = $1
         AND NOT (o.id = ANY($2::uuid[]))
       FOR UPDATE OF o`,
      [targetUserId, soleOwnedOrgIds],
    );

    for (const org of survivingOrgsRes.rows) {
      const successorRes = await client.query<{ user_id: string }>(
        `SELECT user_id
         FROM organization_members
         WHERE organization_id = $1
           AND role = 'owner'
           AND status = 'active'
           AND user_id <> $2
         ORDER BY created_at ASC
         LIMIT 1`,
        [org.id, targetUserId],
      );
      const successor = successorRes.rows[0];
      if (!successor) {
        throw new OperatorActionError(
          409,
          "Organization ownership changed during deletion. Please retry.",
        );
      }
      await client.query(
        `UPDATE organizations SET owner_id = $2 WHERE id = $1`,
        [org.id, successor.user_id],
      );
    }

    await client.query(
      `UPDATE dropboxes d
       SET owner_id = o.owner_id
       FROM organizations o
       WHERE d.organization_id = o.id
         AND d.owner_id = $1
         AND d.organization_id IS NOT NULL
         AND NOT (d.organization_id = ANY($2::uuid[]))`,
      [targetUserId, soleOwnedOrgIds],
    );

    await client.query(
      `UPDATE exchange_rooms er
       SET creator_user_id = o.owner_id
       FROM organizations o
       WHERE er.organization_id = o.id
         AND er.creator_user_id = $1
         AND er.organization_id IS NOT NULL
         AND NOT (er.organization_id = ANY($2::uuid[]))`,
      [targetUserId, soleOwnedOrgIds],
    );

    await client.query(
      `UPDATE matters m
       SET creator_user_id = o.owner_id
       FROM organizations o
       WHERE m.organization_id = o.id
         AND m.creator_user_id = $1
         AND m.organization_id IS NOT NULL
         AND NOT (m.organization_id = ANY($2::uuid[]))`,
      [targetUserId, soleOwnedOrgIds],
    );

    await client.query(
      `UPDATE request_templates rt
       SET creator_user_id = o.owner_id
       FROM organizations o
       WHERE rt.organization_id = o.id
         AND rt.creator_user_id = $1
         AND rt.organization_id IS NOT NULL
         AND NOT (rt.organization_id = ANY($2::uuid[]))`,
      [targetUserId, soleOwnedOrgIds],
    );

    await client.query(
      `UPDATE dispatch_batches db
       SET creator_user_id = o.owner_id,
           encrypted_batch_label = NULL
       FROM organizations o
       WHERE db.organization_id = o.id
         AND db.creator_user_id = $1
         AND db.organization_id IS NOT NULL
         AND NOT (db.organization_id = ANY($2::uuid[]))`,
      [targetUserId, soleOwnedOrgIds],
    );

    const closedDropboxesRes = await client.query<{ id: string }>(
      `UPDATE dropboxes
       SET status = 'closed',
           listed_on_portal = FALSE,
           reminder_email = NULL,
           reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
       WHERE (owner_id = $1 AND (organization_id IS NULL OR organization_id = ANY($2::uuid[])))
          OR organization_id = ANY($2::uuid[])
       RETURNING id`,
      [targetUserId, soleOwnedOrgIds],
    );

    const purgedTransferIdsRes = await client.query<{ id: string }>(
      `UPDATE transfers t
       SET status = 'burned',
           server_key_share = NULL,
           encrypted_sender_label = NULL,
           reminder_email = NULL,
           reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW()),
           storage_purged_at = CASE
             WHEN t.id = ANY($3::uuid[]) THEN COALESCE(t.storage_purged_at, NOW())
             ELSE t.storage_purged_at
           END,
           burn_grace_until = NULL
       WHERE (t.sender_id = $1 AND (
         t.dropbox_id IS NULL
         OR EXISTS (SELECT 1 FROM dropboxes d WHERE d.id = t.dropbox_id AND (d.organization_id IS NULL OR d.organization_id = ANY($2::uuid[])))
       ))
       OR (t.sender_id IS NULL AND t.recipient_id = $1 AND EXISTS (
         SELECT 1 FROM dropboxes d WHERE d.id = t.dropbox_id AND d.owner_id = $1 AND (d.organization_id IS NULL OR d.organization_id = ANY($2::uuid[]))
       ))
       OR t.storage_org_id = ANY($2::uuid[])
       RETURNING t.id`,
      [targetUserId, soleOwnedOrgIds, Array.from(purgedTransferIds)],
    );
    const transferIds = purgedTransferIdsRes.rows.map((r) => r.id);
    if (transferIds.length > 0) {
      await client.query(
        `DELETE FROM transfer_chunks WHERE transfer_id = ANY($1::uuid[])`,
        [transferIds],
      );
      await client.query(
        `DELETE FROM transfer_otps WHERE transfer_id = ANY($1::uuid[])`,
        [transferIds],
      );
      await client.query(
        `DELETE FROM transfer_key_envelopes WHERE transfer_id = ANY($1::uuid[])`,
        [transferIds],
      );
    }

    const purgedRoomsRes = await client.query<{ id: string }>(
      `UPDATE exchange_rooms
       SET status = 'burned',
           burned_at = COALESCE(burned_at, NOW()),
           storage_purged_at = CASE
             WHEN id = ANY($4::uuid[]) THEN COALESCE(storage_purged_at, NOW())
             ELSE storage_purged_at
           END,
           encrypted_room_meta = $3
       WHERE (creator_user_id = $1 AND (organization_id IS NULL OR organization_id = ANY($2::uuid[])))
          OR organization_id = ANY($2::uuid[])
       RETURNING id`,
      [targetUserId, soleOwnedOrgIds, Buffer.alloc(0), Array.from(purgedRoomIds)],
    );

    if (soleOwnedOrgIds.length > 0) {
      await client.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [
        soleOwnedOrgIds,
      ]);
    }

    await client.query(`DELETE FROM sessions WHERE user_id = $1`, [
      targetUserId,
    ]);
    await client.query(`DELETE FROM users WHERE id = $1`, [targetUserId]);

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.user_deleted",
      targetId: targetUserId,
      metadata: {
        reason,
        purged_transfers: transferIds.length,
        purged_rooms: purgedRoomsRes.rowCount ?? 0,
        closed_dropboxes: closedDropboxesRes.rowCount ?? 0,
        deleted_orgs: soleOwnedOrgIds.length,
      },
      ipHash,
    });

    return {
      ok: true,
      deleted_user_id: targetUserId,
      deleted_email: targetUser.email,
      purged_transfers: transferIds.length,
      purged_rooms: purgedRoomsRes.rowCount ?? 0,
      closed_dropboxes: closedDropboxesRes.rowCount ?? 0,
    };
  });
}

export interface OperatorAuditLogEntry {
  readonly id: string;
  readonly seq: number;
  readonly event_type: string;
  readonly actor_user_id: string | null;
  readonly actor_email: string | null;
  readonly target_id: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly ip_hash_prefix: string;
  readonly created_at: string;
}

export async function listOperatorAuditEvents(params: {
  eventType?: string;
  limit?: number;
  offset?: number;
}): Promise<{
  readonly events: readonly OperatorAuditLogEntry[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}> {
  const rawType = params.eventType?.trim() ?? "all";
  const hasTypeFilter = rawType !== "" && rawType !== "all";
  const limit = Math.min(100, Math.max(1, params.limit ?? 50));
  const offset = Math.max(0, params.offset ?? 0);

  const values: unknown[] = [];
  let filterSql = `WHERE g.event_type LIKE 'operator.%'`;
  if (hasTypeFilter) {
    values.push(rawType);
    filterSql = `WHERE g.event_type = $1`;
  }

  values.push(limit, offset);
  const limitIdx = values.length - 1;
  const offsetIdx = values.length;

  const res = await query<{
    id: string;
    seq: string;
    event_type: string;
    actor_user_id: string | null;
    actor_email: string | null;
    target_id: string | null;
    metadata_json: Record<string, unknown>;
    ip_hash: string;
    created_at: Date;
    total_count: number;
  }>(
    `SELECT
       g.id,
       g.seq::text AS seq,
       g.event_type,
       g.actor_user_id,
       u.email AS actor_email,
       g.target_id,
       g.metadata_json,
       g.ip_hash,
       g.created_at,
       COUNT(*) OVER()::int AS total_count
     FROM governance_audit_events g
     LEFT JOIN users u ON u.id = g.actor_user_id
     ${filterSql}
     ORDER BY g.seq DESC
     LIMIT $${limitIdx}
     OFFSET $${offsetIdx}`,
    values,
  );

  return {
    events: res.rows.map((row) => ({
      id: row.id,
      seq: Number(row.seq),
      event_type: row.event_type,
      actor_user_id: row.actor_user_id,
      actor_email: row.actor_email,
      target_id: row.target_id,
      metadata: row.metadata_json ?? {},
      ip_hash_prefix: row.ip_hash.slice(0, 12),
      created_at: row.created_at.toISOString(),
    })),
    total: res.rows[0]?.total_count ?? 0,
    limit,
    offset,
  };
}
