import { TransfersDashboard } from "@/components/dashboard/TransfersDashboard";
import { type OnboardingChecklistStatus } from "@/components/dashboard/OnboardingChecklist";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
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

  const [result, onboardingRes] = await Promise.all([
    query<TransferRow>(
      `SELECT
         t.id,
         t.sender_id,
         t.recipient_id,
         t.direction,
         t.delivery_mode,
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
      emergency_kit_saved_at: Date | null;
      onboarding_dismissed_at: Date | null;
      passkey_count: number;
      sent_count: number;
    }>(
      `SELECT
         u.emergency_kit_saved_at,
         u.onboarding_dismissed_at,
         (SELECT COUNT(*)::int FROM passkeys p WHERE p.user_id = u.id) AS passkey_count,
         (SELECT COUNT(*)::int FROM transfers tr WHERE tr.sender_id = u.id) AS sent_count
       FROM users u
       WHERE u.id = $1
       LIMIT 1`,
      [session.user.id],
    ),
  ]);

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

  const onboardingRow = onboardingRes.rows[0];
  const onboardingStatus: OnboardingChecklistStatus = {
    emergencyKitSaved: Boolean(onboardingRow?.emergency_kit_saved_at),
    passkeyEnrolled: (onboardingRow?.passkey_count ?? 0) > 0,
    firstTransferSent: (onboardingRow?.sent_count ?? 0) > 0,
    dismissed: Boolean(onboardingRow?.onboarding_dismissed_at),
  };

  return (
    <TransfersDashboard
      initialTransfers={items}
      initialNowMs={now.getTime()}
      onboardingStatus={onboardingStatus}
    />
  );
}
