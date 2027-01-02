import { TransfersDashboard } from "@/components/dashboard/TransfersDashboard";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { getPlanLimits, normalizePlanTier } from "@/lib/entitlements/plans";
import { listUnclaimedAssignedAccessCodesForUser } from "@/lib/operator/access-codes";
import { getEffectiveSystemSettingsForSession } from "@/lib/operator/sandbox";
import { loadEffectiveTransferPolicyForUser } from "@/lib/orgs/policies";
import {
  computeLiveTransferStatus,
  type DashboardTransferItem,
} from "@/lib/transfers/status";

export const dynamic = "force-dynamic";

interface TransferRow {
  id: string;
  sender_id: string | null;
  recipient_id: string | null;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  delivery_mode: "magic_link" | "split_key_email";
  resolved_org_id: string | null;
  matter_id: string | null;
  email_sent_at: Date | null;
  encrypted_sender_label: Buffer | null;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  max_downloads: number | null;
  download_count: number;
  available_at: Date | null;
  status: string;
  expires_at: Date;
  storage_purged_at: Date | null;
  created_at: Date;
  ack_ephemeral_public_key: Buffer | null;
  ack_encrypted_ack: Buffer | null;
  ack_created_at: Date | null;
  require_attestation: boolean;
  required_attestation_count: number;
  att_count: number;
  att_sha256_hex: string | null;
  att_signer_label: string | null;
  att_attested_at: Date | null;
}

export default async function DashboardPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const [
    result,
    countsRes,
    onboardingRes,
    effectivePolicy,
    { settings: systemSettings },
  ] = await Promise.all([
    query<TransferRow>(
      `SELECT
         t.id,
         t.sender_id,
         t.recipient_id,
         t.direction,
         t.delivery_mode,
         COALESCE(t.organization_id, d_scope.organization_id, m_scope.organization_id, b_scope.organization_id) AS resolved_org_id,
         t.matter_id,
         t.email_sent_at,
         t.encrypted_sender_label,
         t.chunk_count,
         t.total_size_bytes,
         t.burn_after_view,
         t.max_downloads,
         t.download_count,
         t.available_at,
         t.status,
         t.expires_at,
         t.storage_purged_at,
         t.created_at,
         ta.ephemeral_public_key AS ack_ephemeral_public_key,
         ta.encrypted_ack AS ack_encrypted_ack,
         ta.created_at AS ack_created_at,
         t.require_attestation,
         t.required_attestation_count,
         COALESCE(tat.att_count, 0)::int AS att_count,
         tat.payload_sha256_hex AS att_sha256_hex,
         tat.signer_label AS att_signer_label,
         tat.attested_at AS att_attested_at
       FROM transfers t
       LEFT JOIN dropboxes d_scope ON d_scope.id = t.dropbox_id
       LEFT JOIN matters m_scope ON m_scope.id = t.matter_id
       LEFT JOIN dispatch_batches b_scope ON b_scope.id = t.batch_id
       LEFT JOIN transfer_acknowledgements ta ON ta.transfer_id = t.id
       LEFT JOIN LATERAL (
         SELECT
           latest.payload_sha256_hex,
           latest.signer_label,
           latest.attested_at,
           stats.att_count
         FROM (
           SELECT COUNT(*)::int AS att_count
           FROM transfer_attestations ta_cnt
           WHERE ta_cnt.transfer_id = t.id
         ) stats
         LEFT JOIN LATERAL (
           SELECT ta_row.payload_sha256_hex, ta_row.signer_label, ta_row.attested_at
           FROM transfer_attestations ta_row
           WHERE ta_row.transfer_id = t.id
           ORDER BY ta_row.attestation_step DESC
           LIMIT 1
         ) latest ON TRUE
       ) tat ON TRUE
       WHERE t.sender_id = $1
          OR t.recipient_id = $1
       ORDER BY t.created_at DESC
       LIMIT 100`,
      [session.user.id],
    ),
    query<{
      transfer_count: number;
      dropbox_count: number;
      room_count: number;
      matter_count: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM transfers t WHERE t.sender_id = $1 OR t.recipient_id = $1) AS transfer_count,
         (SELECT COUNT(*)::int FROM dropboxes d WHERE d.owner_id = $1 AND d.status = 'active' AND d.expires_at > NOW()) AS dropbox_count,
         (SELECT COUNT(*)::int FROM exchange_rooms r WHERE r.creator_user_id = $1 AND r.status = 'active' AND r.expires_at > NOW()) AS room_count,
         (SELECT COUNT(*)::int FROM matters m WHERE m.creator_user_id = $1 AND m.status = 'active') AS matter_count`,
      [session.user.id],
    ),
    query<{
      emergency_kit_saved_at: Date | null;
      onboarding_dismissed_at: Date | null;
      tour_completed_at: Date | null;
      passkey_count: number;
      totp_enabled: boolean;
      pending_org_invite_count: number;
    }>(
      `SELECT
         u.emergency_kit_saved_at,
         u.onboarding_dismissed_at,
         u.tour_completed_at,
         (SELECT COUNT(*)::int FROM passkeys p WHERE p.user_id = $1) AS passkey_count,
         EXISTS (
           SELECT 1
           FROM user_totp_mfa tm
           WHERE tm.user_id = $1
             AND tm.enabled_at IS NOT NULL
         ) AS totp_enabled,
         (
           SELECT COUNT(*)::int
           FROM organization_members om
           WHERE om.user_id = $1
             AND om.status = 'pending'
         ) AS pending_org_invite_count
       FROM users u
       WHERE u.id = $1
       LIMIT 1`,
      [session.user.id],
    ),
    loadEffectiveTransferPolicyForUser(session.user.id),
    getEffectiveSystemSettingsForSession(session),
  ]);

  const planMaxTtlSeconds = getPlanLimits(
    normalizePlanTier(session.user.planTier),
  ).maxTtlSeconds;
  const unclaimedTrialCodes = systemSettings.accessCodesEnabled
    ? await listUnclaimedAssignedAccessCodesForUser(session.user.id).catch(
        () => [],
      )
    : [];
  const effectiveMaxTtlSeconds = Math.min(
    planMaxTtlSeconds,
    effectivePolicy.maxTtlSeconds ?? planMaxTtlSeconds,
  );

  const now = new Date();
  const items: DashboardTransferItem[] = result.rows.map((row) => {
    const isLabelOwner =
      row.sender_id === session.user.id ||
      (row.sender_id === null && row.recipient_id === session.user.id);
    const isAckOwner =
      row.sender_id === session.user.id &&
      row.ack_ephemeral_public_key !== null &&
      row.ack_encrypted_ack !== null &&
      row.ack_created_at !== null;

    return {
      id: row.id,
      direction: row.direction,
      deliveryMode: row.delivery_mode,
      emailSentAt: row.email_sent_at ? row.email_sent_at.toISOString() : null,
      encryptedSenderLabel:
        isLabelOwner && row.encrypted_sender_label
          ? encodeBase64Url(new Uint8Array(row.encrypted_sender_label))
          : null,
      canEditLabel: isLabelOwner,
      chunkCount: row.chunk_count,
      totalSizeBytes: Number(row.total_size_bytes),
      burnAfterView: row.burn_after_view,
      maxDownloads: row.max_downloads,
      downloadCount: row.download_count,
      availableAt: row.available_at ? row.available_at.toISOString() : null,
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
      organizationId: row.resolved_org_id,
      matterId: row.matter_id,
      effectiveMaxTtlSeconds,
      acknowledgement: isAckOwner
        ? {
          ephemeralPublicKey: encodeBase64Url(
            new Uint8Array(row.ack_ephemeral_public_key!),
          ),
          encryptedAck: encodeBase64Url(
            new Uint8Array(row.ack_encrypted_ack!),
          ),
          createdAt: row.ack_created_at!.toISOString(),
        }
        : null,
      requireAttestation: row.require_attestation,
      requiredAttestationCount: row.required_attestation_count,
      attestationCount: row.att_count,
      attestation:
        row.att_sha256_hex && row.att_attested_at
          ? {
              payloadSha256Hex: row.att_sha256_hex,
              signerLabel: row.att_signer_label,
              attestedAt: row.att_attested_at.toISOString(),
            }
          : null,
    };
  });

  const countsRow = countsRes.rows[0];
  const onboardingRow = onboardingRes.rows[0];
  const totalWorkspaceItems =
    (countsRow?.transfer_count ?? 0) +
    (countsRow?.dropbox_count ?? 0) +
    (countsRow?.room_count ?? 0) +
    (countsRow?.matter_count ?? 0);

  const firstActionCompleted =
    (countsRow?.transfer_count ?? 0) +
      (countsRow?.dropbox_count ?? 0) +
      (countsRow?.room_count ?? 0) >
    0;

  return (
    <TransfersDashboard
      initialTransfers={items}
      initialNowMs={now.getTime()}
      totalWorkspaceItems={totalWorkspaceItems}
      workspaceCounts={{
        dropboxes: countsRow?.dropbox_count ?? 0,
        rooms: countsRow?.room_count ?? 0,
        folders: countsRow?.matter_count ?? 0,
      }}
      pendingOrgInviteCount={onboardingRow?.pending_org_invite_count ?? 0}
      userEmail={session.user.email}
      betaFeedbackEnabled={systemSettings.betaFeedbackEnabled}
      unclaimedTrialCode={unclaimedTrialCodes[0] ?? null}
      onboardingStatus={{
        emergencyKitSaved: Boolean(onboardingRow?.emergency_kit_saved_at),
        passkeyEnrolled: (onboardingRow?.passkey_count ?? 0) > 0,
        totpEnabled: Boolean(onboardingRow?.totp_enabled),
        firstTransferSent: firstActionCompleted,
        dismissed: Boolean(onboardingRow?.onboarding_dismissed_at),
        tourCompleted: Boolean(onboardingRow?.tour_completed_at),
      }}
    />
  );
}
