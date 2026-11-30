import type {
  AbuseCategory,
  AbuseReportStatus,
  AbuseTargetKind,
} from "@/lib/abuse/validation";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { dispatchTransferBurnedNotification } from "@/lib/email/notifications";
import { burnAndPurgeRoom } from "@/lib/rooms/auth";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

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
  };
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
  const [reportsRes, jobsRes, transfersRes, roomsRes, auditRes] =
    await Promise.all([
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
         WHERE event_type IN ('operator.report_triaged', 'operator.resource_takedown')
         ORDER BY seq DESC
         LIMIT 20`,
      ),
    ]);

  const r = reportsRes.rows[0];
  const j = jobsRes.rows[0];
  const t = transfersRes.rows[0];
  const rm = roomsRes.rows[0];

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
    },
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
