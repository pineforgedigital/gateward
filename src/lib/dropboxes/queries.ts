import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  type ChecklistSlotStatus,
  computeLiveDropboxStatus,
  type DropboxChecklistSlotOwner,
  type DropboxSummaryItem,
  type InboundTransferSummaryItem,
  parseStoredIntakeSchema,
} from "@/lib/dropboxes/validation";
import { loadUserActiveOrganizations } from "@/lib/orgs/queries";
import type { ActiveOrgOption, OrgRole } from "@/lib/orgs/validation";
import type {
  DropboxReminderScheduleStatus,
  DropboxReminderScheduleSummary,
} from "@/lib/reminders";
import { computeLiveTransferStatus } from "@/lib/transfers/status";

interface DropboxRow {
  id: string;
  title: string;
  matter_id: string | null;
  organization_id: string | null;
  organization_name: string | null;
  member_role: OrgRole | null;
  listed_on_portal: boolean;
  allow_partial_submission: boolean;
  rename_pattern: string | null;
  chase_enabled: boolean;
  chase_paused_at: Date | null;
  chase_cancelled_at: Date | null;
  active_recipient_count: number | null;
  quorum_threshold: number | null;
  max_size_bytes: string;
  max_submissions: number;
  submission_count: number;
  intake_schema_json: unknown;
  status: string;
  expires_at: Date;
  created_at: Date;
}

interface InboundTransferRow {
  id: string;
  dropbox_id: string | null;
  dropbox_title: string | null;
  matter_id: string | null;
  dropbox_rename_pattern: string | null;
  checklist_slot_id: string | null;
  checklist_slot_key: string | null;
  checklist_slot_label: string | null;
  checklist_slot_rename_pattern: string | null;
  checklist_slot_status: ChecklistSlotStatus | null;
  organization_id: string | null;
  organization_name: string | null;
  quorum_threshold: number | null;
  has_key_envelope: boolean;
  can_burn: boolean;
  chunk_count: number;
  total_size_bytes: string;
  download_count: number;
  status: string;
  expires_at: Date;
  storage_purged_at: Date | null;
  created_at: Date;
}

interface OwnerKeysRow {
  kdf_salt: Buffer | null;
  encrypted_private_key: Buffer;
}

export interface OwnerDropboxesWorkspace {
  dropboxes: DropboxSummaryItem[];
  inboundTransfers: InboundTransferSummaryItem[];
  activeOrganizations: ActiveOrgOption[];
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  nowMs: number;
}

/**
 * Loads personal and team dropboxes, accessible inbound submissions, active team scopes,
 * and wrapped identity key metadata for the authenticated user.
 */
export async function loadOwnerDropboxesWorkspace(
  userId: string,
): Promise<OwnerDropboxesWorkspace> {
  const [dropboxesRes, inboundRes, userKeysRes, activeOrganizations] =
    await Promise.all([
      query<DropboxRow>(
        `SELECT
           d.id,
           d.title,
           d.matter_id,
           d.organization_id,
           o.name AS organization_name,
           om.role AS member_role,
           d.listed_on_portal,
           d.allow_partial_submission,
           d.rename_pattern,
           d.chase_enabled,
           d.chase_paused_at,
           d.chase_cancelled_at,
           CASE
             WHEN d.organization_id IS NULL THEN NULL
             ELSE (
               SELECT COUNT(*)::int
               FROM organization_members m2
               WHERE m2.organization_id = d.organization_id
                 AND m2.status = 'active'
             )
           END AS active_recipient_count,
           d.quorum_threshold,
           d.max_size_bytes,
           d.max_submissions,
           d.submission_count,
           d.intake_schema_json,
           d.status,
           d.expires_at,
           d.created_at
         FROM dropboxes d
         LEFT JOIN organizations o ON o.id = d.organization_id
         LEFT JOIN organization_members om
           ON om.organization_id = d.organization_id
          AND om.user_id = $1
          AND om.status = 'active'
         WHERE (d.organization_id IS NULL AND d.owner_id = $1)
            OR (d.organization_id IS NOT NULL AND om.user_id IS NOT NULL)
         ORDER BY d.created_at DESC
         LIMIT 100`,
        [userId],
      ),
      query<InboundTransferRow>(
        `SELECT
           t.id,
           t.dropbox_id,
           d.title AS dropbox_title,
           d.matter_id,
           d.rename_pattern AS dropbox_rename_pattern,
           t.checklist_slot_id,
           dcs.slot_key AS checklist_slot_key,
           dcs.label AS checklist_slot_label,
           dcs.rename_pattern AS checklist_slot_rename_pattern,
           dcs.status AS checklist_slot_status,
           d.organization_id,
           o.name AS organization_name,
           d.quorum_threshold,
           CASE
             WHEN d.organization_id IS NULL THEN (t.wrapped_mtk IS NOT NULL)
             ELSE (tke.id IS NOT NULL)
           END AS has_key_envelope,
           CASE
             WHEN d.organization_id IS NULL THEN (t.recipient_id = $1)
             ELSE (om.role IN ('owner', 'admin'))
           END AS can_burn,
           t.chunk_count,
           t.total_size_bytes,
           t.download_count,
           t.status,
           t.expires_at,
           t.storage_purged_at,
           t.created_at
         FROM transfers t
         LEFT JOIN dropboxes d ON d.id = t.dropbox_id
         LEFT JOIN dropbox_checklist_slots dcs ON dcs.id = t.checklist_slot_id
         LEFT JOIN organizations o ON o.id = d.organization_id
         LEFT JOIN organization_members om
           ON om.organization_id = d.organization_id
          AND om.user_id = $1
          AND om.status = 'active'
         LEFT JOIN transfer_key_envelopes tke
           ON tke.transfer_id = t.id
          AND tke.user_id = $1
         WHERE t.direction = 'inbound_dropbox'
           AND (
             (d.organization_id IS NULL AND t.recipient_id = $1)
             OR (d.organization_id IS NOT NULL AND om.user_id IS NOT NULL)
           )
         ORDER BY t.created_at DESC
         LIMIT 100`,
        [userId],
      ),
      query<OwnerKeysRow>(
        `SELECT kdf_salt, encrypted_private_key
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [userId],
      ),
      loadUserActiveOrganizations(userId),
    ]);

  const dropboxIds = dropboxesRes.rows.map((r) => r.id);
  const slotsByDropboxId = new Map<string, DropboxChecklistSlotOwner[]>();
  const schedulesByDropboxId = new Map<string, DropboxReminderScheduleSummary[]>();
  if (dropboxIds.length > 0) {
    const [slotsRes, schedulesRes] = await Promise.all([
      query<{
        id: string;
        dropbox_id: string;
        slot_key: string;
        label: string;
        description: string | null;
        instructions: string | null;
        accepted_extensions: string[] | null;
        strict_extensions: boolean;
        rename_pattern: string | null;
        required: boolean;
        sort_order: number;
        status: ChecklistSlotStatus;
        latest_transfer_id: string | null;
        review_note: string | null;
        reviewed_at: Date | null;
        updated_at: Date;
      }>(
        `SELECT
           id,
           dropbox_id,
           slot_key,
           label,
           description,
           instructions,
           accepted_extensions,
           strict_extensions,
           rename_pattern,
           required,
           sort_order,
           status,
           latest_transfer_id,
           review_note,
           reviewed_at,
           updated_at
         FROM dropbox_checklist_slots
         WHERE dropbox_id = ANY($1::uuid[])
         ORDER BY sort_order ASC, created_at ASC`,
        [dropboxIds],
      ),
      query<{
        id: string;
        dropbox_id: string;
        offset_hours: number;
        scheduled_for: Date;
        status: DropboxReminderScheduleStatus;
        sent_at: Date | null;
        cancelled_at: Date | null;
      }>(
        `SELECT
           id,
           dropbox_id,
           offset_hours,
           scheduled_for,
           status,
           sent_at,
           cancelled_at
         FROM dropbox_reminder_schedules
         WHERE dropbox_id = ANY($1::uuid[])
         ORDER BY offset_hours DESC`,
        [dropboxIds],
      ),
    ]);
    for (const s of slotsRes.rows) {
      const list = slotsByDropboxId.get(s.dropbox_id) ?? [];
      list.push({
        id: s.id,
        slotKey: s.slot_key,
        label: s.label,
        description: s.description,
        instructions: s.instructions,
        acceptedExtensions: s.accepted_extensions ?? [],
        strictExtensions: s.strict_extensions,
        renamePattern: s.rename_pattern,
        required: s.required,
        sortOrder: s.sort_order,
        status: s.status,
        reviewNote: s.review_note,
        latestTransferId: s.latest_transfer_id,
        reviewedAt: s.reviewed_at ? s.reviewed_at.toISOString() : null,
        updatedAt: s.updated_at.toISOString(),
      });
      slotsByDropboxId.set(s.dropbox_id, list);
    }
    for (const sched of schedulesRes.rows) {
      const list = schedulesByDropboxId.get(sched.dropbox_id) ?? [];
      list.push({
        id: sched.id,
        offsetHours: sched.offset_hours,
        scheduledFor: sched.scheduled_for.toISOString(),
        status: sched.status,
        sentAt: sched.sent_at ? sched.sent_at.toISOString() : null,
        cancelledAt: sched.cancelled_at ? sched.cancelled_at.toISOString() : null,
      });
      schedulesByDropboxId.set(sched.dropbox_id, list);
    }
  }

  const now = new Date();

  const dropboxes: DropboxSummaryItem[] = dropboxesRes.rows.map((row) => ({
    id: row.id,
    title: row.title,
    matterId: row.matter_id,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    memberRole: row.member_role,
    listedOnPortal: row.listed_on_portal,
    allowPartialSubmission: row.allow_partial_submission,
    renamePattern: row.rename_pattern,
    chaseEnabled: row.chase_enabled,
    chasePausedAt: row.chase_paused_at
      ? row.chase_paused_at.toISOString()
      : null,
    chaseCancelledAt: row.chase_cancelled_at
      ? row.chase_cancelled_at.toISOString()
      : null,
    reminderSchedules: schedulesByDropboxId.get(row.id) ?? [],
    activeRecipientCount: row.active_recipient_count,
    quorumThreshold: row.quorum_threshold,
    maxSizeBytes: Number(row.max_size_bytes),
    maxSubmissions: row.max_submissions,
    submissionCount: row.submission_count,
    intakeSchema: parseStoredIntakeSchema(row.intake_schema_json),
    checklistSlots: slotsByDropboxId.get(row.id) ?? [],
    status: row.status,
    liveStatus: computeLiveDropboxStatus(
      { status: row.status, expiresAt: row.expires_at },
      now,
    ),
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  }));

  const inboundTransfers: InboundTransferSummaryItem[] = inboundRes.rows.map(
    (row) => ({
      id: row.id,
      dropboxId: row.dropbox_id,
      dropboxTitle: row.dropbox_title,
      matterId: row.matter_id,
      dropboxRenamePattern: row.dropbox_rename_pattern,
      checklistSlotId: row.checklist_slot_id,
      checklistSlotKey: row.checklist_slot_key,
      checklistSlotLabel: row.checklist_slot_label,
      checklistSlotRenamePattern: row.checklist_slot_rename_pattern,
      checklistSlotStatus: row.checklist_slot_status,
      organizationId: row.organization_id,
      organizationName: row.organization_name,
      quorumThreshold: row.quorum_threshold,
      hasKeyEnvelope: row.has_key_envelope,
      canBurn: row.can_burn,
      chunkCount: row.chunk_count,
      totalSizeBytes: Number(row.total_size_bytes),
      downloadCount: row.download_count,
      status: row.status,
      liveStatus: computeLiveTransferStatus(
        {
          status: row.status,
          downloadCount: row.download_count,
          expiresAt: row.expires_at,
        },
        now,
      ),
      expiresAt: row.expires_at.toISOString(),
      storagePurgedAt: row.storage_purged_at
        ? row.storage_purged_at.toISOString()
        : null,
      createdAt: row.created_at.toISOString(),
    }),
  );

  const keysRow = userKeysRes.rows[0];
  const accountKeys = keysRow
    ? {
        kdfSalt: keysRow.kdf_salt
          ? encodeBase64Url(new Uint8Array(keysRow.kdf_salt))
          : null,
        encryptedPrivateKey: encodeBase64Url(
          new Uint8Array(keysRow.encrypted_private_key),
        ),
      }
    : null;

  return {
    dropboxes,
    inboundTransfers,
    activeOrganizations,
    accountKeys,
    nowMs: now.getTime(),
  };
}
