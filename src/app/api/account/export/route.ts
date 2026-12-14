import { buildAccountMetadataExport } from "@/lib/account/metadata-export";
import { getCurrentSession } from "@/lib/auth/session";
import { computePublicKeyFingerprint, decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

type TimestampLike = Date | string | null | undefined;

interface AccountExportUserRow {
  first_name: string | null;
  last_name: string | null;
  email_verified_at: TimestampLike;
  vault_auto_lock_minutes: number | null;
  notify_on_transfer_viewed: boolean;
  notify_on_transfer_burned: boolean;
  notify_on_dropbox_submission: boolean;
  notify_on_attestation_completed: boolean;
  notify_on_room_item: boolean;
  notify_on_expiry_summary: boolean;
  emergency_kit_saved_at: TimestampLike;
  recovery_key_rotated_at: TimestampLike;
}

interface PasskeyExportRow {
  id: string;
  label: string | null;
  prf_supported: boolean;
  created_at: Date | string;
  last_used_at: TimestampLike;
}

interface SessionExportRow {
  id: string;
  user_agent_family: string | null;
  created_at: Date | string;
  last_seen_at: TimestampLike;
  expires_at: Date | string;
}

interface OrgExportRow {
  id: string;
  name: string;
  slug: string;
  role: string;
  status: string;
  joined_at: TimestampLike;
  require_member_mfa: boolean;
}

interface WorkspaceCountsRow {
  transfers_count: string;
  dropboxes_count: string;
  rooms_count: string;
  matters_count: string;
  contacts_count: string;
}

interface TransferExportRow {
  id: string;
  direction: string;
  delivery_mode: string;
  status: string;
  chunk_count: number;
  total_size_bytes: string;
  download_count: number;
  max_downloads: number | null;
  created_at: Date | string;
  expires_at: Date | string;
}

interface DropboxExportRow {
  id: string;
  title: string;
  status: string;
  submission_count: number;
  max_submissions: number;
  max_size_bytes: string;
  created_at: Date | string;
  expires_at: Date | string;
}

interface RoomExportRow {
  id: string;
  status: string;
  guest_uploads_paused: boolean;
  pin_required: boolean;
  used_bytes: string;
  max_total_bytes: string;
  created_at: Date | string;
  expires_at: Date | string;
}

interface GovernanceExportRow {
  seq: string;
  event_type: string;
  target_id: string | null;
  created_at: Date | string;
}

function toIsoOrNull(value: TimestampLike): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function toIsoRequired(value: TimestampLike, fallback: string): string {
  return toIsoOrNull(value) ?? fallback;
}

export async function GET(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.accountExport,
  );
  if (limited) return limited;

  const userId = session.user.id;
  const fingerprint = await computePublicKeyFingerprint(
    decodeBase64Url(session.user.publicKeyBase64Url),
  );

  const [
    userRes,
    totpRes,
    backupRes,
    passkeysRes,
    sessionsRes,
    orgsRes,
    countsRes,
    transfersRes,
    dropboxesRes,
    roomsRes,
    govRes,
  ] = await Promise.all([
    query<AccountExportUserRow>(
      `SELECT
         first_name,
         last_name,
         email_verified_at,
         vault_auto_lock_minutes,
         notify_on_transfer_viewed,
         notify_on_transfer_burned,
         notify_on_dropbox_submission,
         notify_on_attestation_completed,
         notify_on_room_item,
         notify_on_expiry_summary,
         emergency_kit_saved_at,
         recovery_key_rotated_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    ),
    query<{ enabled_at: TimestampLike }>(
      `SELECT enabled_at FROM user_totp_mfa WHERE user_id = $1 LIMIT 1`,
      [userId],
    ),
    query<{ unused_count: string }>(
      `SELECT COUNT(*)::text AS unused_count
       FROM user_totp_backup_codes
       WHERE user_id = $1 AND used_at IS NULL`,
      [userId],
    ),
    query<PasskeyExportRow>(
      `SELECT id, label, prf_supported, created_at, last_used_at
       FROM passkeys
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [userId],
    ),
    query<SessionExportRow>(
      `SELECT id, user_agent_family, created_at, last_seen_at, expires_at
       FROM sessions
       WHERE user_id = $1 AND expires_at > NOW()
       ORDER BY created_at DESC`,
      [userId],
    ),
    query<OrgExportRow>(
      `SELECT
         o.id,
         o.name,
         o.slug,
         om.role,
         om.status,
         om.joined_at,
         COALESCE(op.require_member_mfa, FALSE) AS require_member_mfa
       FROM organization_members om
       INNER JOIN organizations o ON o.id = om.organization_id
       LEFT JOIN org_policies op ON op.organization_id = o.id
       WHERE om.user_id = $1
       ORDER BY om.created_at DESC`,
      [userId],
    ),
    query<WorkspaceCountsRow>(
      `SELECT
         (SELECT COUNT(*)::text FROM transfers WHERE sender_id = $1) AS transfers_count,
         (SELECT COUNT(*)::text FROM dropboxes WHERE owner_id = $1) AS dropboxes_count,
         (SELECT COUNT(*)::text FROM exchange_rooms WHERE creator_user_id = $1) AS rooms_count,
         (SELECT COUNT(*)::text FROM matters WHERE creator_user_id = $1) AS matters_count,
         (SELECT COUNT(*)::text FROM contacts WHERE user_id = $1) AS contacts_count`,
      [userId],
    ),
    query<TransferExportRow>(
      `SELECT
         id,
         direction,
         delivery_mode,
         status,
         chunk_count,
         total_size_bytes::text AS total_size_bytes,
         download_count,
         max_downloads,
         created_at,
         expires_at
       FROM transfers
       WHERE sender_id = $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [userId],
    ),
    query<DropboxExportRow>(
      `SELECT
         id,
         title,
         status,
         submission_count,
         max_submissions,
         max_size_bytes::text AS max_size_bytes,
         created_at,
         expires_at
       FROM dropboxes
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [userId],
    ),
    query<RoomExportRow>(
      `SELECT
         id,
         status,
         guest_uploads_paused,
         pin_required,
         used_bytes::text AS used_bytes,
         max_total_bytes::text AS max_total_bytes,
         created_at,
         expires_at
       FROM exchange_rooms
       WHERE creator_user_id = $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [userId],
    ),
    query<GovernanceExportRow>(
      `SELECT seq::text AS seq, event_type, target_id, created_at
       FROM governance_audit_events
       WHERE scope_type = 'user' AND scope_id = $1
       ORDER BY seq DESC
       LIMIT 200`,
      [userId],
    ),
  ]);

  const userRow = userRes.rows[0];
  if (!userRow) {
    return jsonNoStore({ error: "Account not found." }, 404);
  }

  const countsRow = countsRes.rows[0];
  const totpEnabledAt = totpRes.rows[0]?.enabled_at ?? null;
  const exportedAt = new Date().toISOString();
  const epochFallback = new Date(0).toISOString();

  const payload = buildAccountMetadataExport({
    exportedAt,
    account: {
      id: userId,
      email: session.user.email,
      firstName: userRow.first_name,
      lastName: userRow.last_name,
      planTier: session.user.planTier,
      createdAt: toIsoRequired(session.user.createdAt, epochFallback),
      emailVerifiedAt: toIsoOrNull(userRow.email_verified_at),
      keyFingerprint: fingerprint,
    },
    preferences: {
      vaultAutoLockMinutes:
        userRow.vault_auto_lock_minutes === 0 ||
          userRow.vault_auto_lock_minutes === 15 ||
          userRow.vault_auto_lock_minutes === 60
          ? userRow.vault_auto_lock_minutes
          : 60,
      notifyOnTransferViewed: userRow.notify_on_transfer_viewed,
      notifyOnTransferBurned: userRow.notify_on_transfer_burned,
      notifyOnDropboxSubmission: userRow.notify_on_dropbox_submission,
      notifyOnAttestationCompleted: userRow.notify_on_attestation_completed,
      notifyOnRoomItem: userRow.notify_on_room_item,
      notifyOnExpirySummary: userRow.notify_on_expiry_summary,
      emergencyKitSavedAt: toIsoOrNull(userRow.emergency_kit_saved_at),
      recoveryKeyRotatedAt: toIsoOrNull(userRow.recovery_key_rotated_at),
    },
    security: {
      totpEnabled: Boolean(totpEnabledAt),
      totpEnabledAt: toIsoOrNull(totpEnabledAt),
      unusedBackupCodes: Number.parseInt(
        backupRes.rows[0]?.unused_count ?? "0",
        10,
      ),
      passkeys: passkeysRes.rows.map((p) => ({
        id: p.id,
        label: p.label,
        prfSupported: p.prf_supported,
        createdAt: toIsoRequired(p.created_at, epochFallback),
        lastUsedAt: toIsoOrNull(p.last_used_at),
      })),
      activeSessions: sessionsRes.rows.map((s) => ({
        id: s.id,
        userAgentFamily: s.user_agent_family,
        createdAt: toIsoRequired(s.created_at, epochFallback),
        lastSeenAt: toIsoOrNull(s.last_seen_at),
        expiresAt: toIsoRequired(s.expires_at, epochFallback),
      })),
    },
    organizations: orgsRes.rows.map((org) => ({
      id: org.id,
      name: org.name,
      slug: org.slug,
      role: org.role,
      status: org.status,
      joinedAt: toIsoOrNull(org.joined_at),
      requireMemberMfa: org.require_member_mfa,
    })),
    workspaceSummary: {
      transfersCount: Number.parseInt(countsRow?.transfers_count ?? "0", 10),
      dropboxesCount: Number.parseInt(countsRow?.dropboxes_count ?? "0", 10),
      roomsCount: Number.parseInt(countsRow?.rooms_count ?? "0", 10),
      mattersCount: Number.parseInt(countsRow?.matters_count ?? "0", 10),
      contactsCount: Number.parseInt(countsRow?.contacts_count ?? "0", 10),
    },
    recentTransfers: transfersRes.rows.map((t) => ({
      id: t.id,
      direction: t.direction,
      deliveryMode: t.delivery_mode,
      status: t.status,
      chunkCount: t.chunk_count,
      totalSizeBytes: Number(t.total_size_bytes),
      downloadCount: t.download_count,
      maxDownloads: t.max_downloads,
      createdAt: toIsoRequired(t.created_at, epochFallback),
      expiresAt: toIsoRequired(t.expires_at, epochFallback),
    })),
    recentDropboxes: dropboxesRes.rows.map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      submissionCount: d.submission_count,
      maxSubmissions: d.max_submissions,
      maxSizeBytes: Number(d.max_size_bytes),
      createdAt: toIsoRequired(d.created_at, epochFallback),
      expiresAt: toIsoRequired(d.expires_at, epochFallback),
    })),
    recentRooms: roomsRes.rows.map((r) => ({
      id: r.id,
      status: r.status,
      guestUploadsPaused: r.guest_uploads_paused,
      pinRequired: r.pin_required,
      usedBytes: Number(r.used_bytes),
      maxTotalBytes: Number(r.max_total_bytes),
      createdAt: toIsoRequired(r.created_at, epochFallback),
      expiresAt: toIsoRequired(r.expires_at, epochFallback),
    })),
    recentGovernanceEvents: govRes.rows.map((e) => ({
      seq: Number(e.seq),
      eventType: e.event_type,
      targetId: e.target_id,
      createdAt: toIsoRequired(e.created_at, epochFallback),
    })),
  });

  const ipHash = hashClientIp(request);
  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: userId,
      actorUserId: userId,
      eventType: "account.metadata_exported",
      targetId: userId,
      metadata: { schema_version: 1 },
      ipHash,
    });
  });

  const datePart = exportedAt.slice(0, 10);
  return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="gateward-account-metadata-${datePart}.json"`,
      "Cache-Control": "no-store",
    },
  });
}