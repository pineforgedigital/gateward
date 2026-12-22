import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  createPresignedGetUrls,
  deleteTransferPrefixObjects,
} from "@/lib/storage/s3";
import { computeBurnGraceSeconds } from "@/lib/storage/verify-chunks";
import { createBurnToken } from "@/lib/transfers/burn-token";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface LockedTransferRow {
  id: string;
  direction: string;
  status: string;
  expires_at: Date;
  organization_id: string | null;
  storage_org_id: string | null;
  quorum_threshold: number | null;
  encrypted_metadata: Buffer;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
}

interface LockedCeremonyRow {
  id: string;
  transfer_id: string;
  initiator_user_id: string;
  required_shares: number;
  expires_at: Date;
}

interface ActiveApprovalRow {
  approver_user_id: string;
  share_index: number;
  ephemeral_public_key: Buffer;
  rewrapped_share: Buffer;
}

async function purgeExpiredQuorumTransfer(
  transferId: string,
  _chunkCount: number,
  storageOrgId: string | null,
  ipHash: string,
): Promise<void> {
  try {
    await deleteTransferPrefixObjects(transferId, storageOrgId);
    await withTransaction(async (client) => {
      await client.query(
        `DELETE FROM transfer_key_envelopes WHERE transfer_id = $1`,
        [transferId],
      );
      await client.query(
        `DELETE FROM quorum_ceremonies WHERE transfer_id = $1`,
        [transferId],
      );
      const updated = await client.query<{ id: string }>(
        `UPDATE transfers
         SET storage_purged_at = NOW()
         WHERE id = $1
           AND storage_purged_at IS NULL
         RETURNING id`,
        [transferId],
      );
      if (updated.rowCount === 1) {
        await insertAuditEvent(client, {
          transferId,
          eventType: "expired_purged",
          ipHash,
        });
      }
    });
  } catch {
    // Reaper job remains Layer 3 fallback.
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; ceremonyId: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.reveal,
  );
  if (limited) return limited;

  const { id: transferId, ceremonyId } = await context.params;
  if (
    !transferIdSchema.safeParse(transferId).success ||
    !transferIdSchema.safeParse(ceremonyId).success
  ) {
    return unavailableResponse();
  }

  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const txRes = await client.query<LockedTransferRow>(
      `SELECT
         t.id,
         t.direction,
         t.status,
         t.expires_at,
         d.organization_id,
         t.storage_org_id,
         d.quorum_threshold,
         t.encrypted_metadata,
         t.chunk_count,
         t.total_size_bytes,
         t.burn_after_view
       FROM transfers t
       JOIN dropboxes d ON d.id = t.dropbox_id
       WHERE t.id = $1
       FOR UPDATE OF t`,
      [transferId],
    );
    const tx = txRes.rows[0];
    if (
      !tx ||
      tx.direction !== "inbound_dropbox" ||
      !tx.organization_id ||
      tx.quorum_threshold === null ||
      tx.quorum_threshold < 2
    ) {
      return {
        kind: "unavailable" as const,
        expiredChunkCount: null,
        storageOrgId: null,
      };
    }

    const memberRes = await client.query<{ status: string }>(
      `SELECT status
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
       LIMIT 1`,
      [tx.organization_id, session.user.id],
    );
    if (memberRes.rows[0]?.status !== "active") {
      return {
        kind: "error" as const,
        status: 403,
        error: "Active organization membership is required to finalize a quorum ceremony.",
      };
    }

    const mfaDenied = await assertOrgMemberMfa(
      session.user.id,
      tx.organization_id,
      client,
    );
    if (mfaDenied) {
      return { kind: "mfa_required" as const, response: mfaDenied };
    }

    if (tx.status !== "active") {
      return {
        kind: "unavailable" as const,
        expiredChunkCount: null,
        storageOrgId: null,
      };
    }

    if (tx.expires_at.getTime() <= Date.now()) {
      await client.query(
        `UPDATE transfers SET status = 'expired' WHERE id = $1`,
        [tx.id],
      );
      return {
        kind: "unavailable" as const,
        expiredChunkCount: tx.chunk_count,
        storageOrgId: tx.storage_org_id,
      };
    }

    const ceremonyRes = await client.query<LockedCeremonyRow>(
      `SELECT id, transfer_id, initiator_user_id, required_shares, expires_at
       FROM quorum_ceremonies
       WHERE id = $1
         AND transfer_id = $2
       FOR UPDATE`,
      [ceremonyId, tx.id],
    );
    const ceremony = ceremonyRes.rows[0];
    if (!ceremony || ceremony.expires_at.getTime() <= Date.now()) {
      return {
        kind: "unavailable" as const,
        expiredChunkCount: null,
        storageOrgId: null,
      };
    }

    if (ceremony.initiator_user_id !== session.user.id) {
      return {
        kind: "error" as const,
        status: 403,
        error: "Only the ceremony initiator can finalize this quorum ceremony.",
      };
    }

    const initiatorEnvelopeRes = await client.query<{
      ephemeral_public_key: Buffer;
      wrapped_mtk: Buffer;
      share_index: number | null;
      recipient_key_version: number | null;
    }>(
      `SELECT ephemeral_public_key, wrapped_mtk, share_index, recipient_key_version
       FROM transfer_key_envelopes
       WHERE transfer_id = $1
         AND user_id = $2
       LIMIT 1`,
      [tx.id, session.user.id],
    );
    const initiatorEnvelope = initiatorEnvelopeRes.rows[0];
    if (!initiatorEnvelope || initiatorEnvelope.share_index === null) {
      return {
        kind: "error" as const,
        status: 403,
        error: "Initiator no longer holds a valid key share for this submission.",
      };
    }

    // Count ONLY peer approvals from currently active organization members holding a share envelope.
    const approvalsRes = await client.query<ActiveApprovalRow>(
      `SELECT
         qca.approver_user_id,
         tke.share_index,
         qca.ephemeral_public_key,
         qca.rewrapped_share
       FROM quorum_ceremony_approvals qca
       JOIN organization_members om
         ON om.organization_id = $2
        AND om.user_id = qca.approver_user_id
        AND om.status = 'active'
       JOIN transfer_key_envelopes tke
         ON tke.transfer_id = $3
        AND tke.user_id = qca.approver_user_id
        AND tke.share_index IS NOT NULL
       WHERE qca.ceremony_id = $1
         AND qca.approver_user_id <> $4
       ORDER BY qca.created_at ASC`,
      [ceremony.id, tx.organization_id, tx.id, session.user.id],
    );

    const totalValidShares = 1 + approvalsRes.rows.length;
    if (totalValidShares < ceremony.required_shares) {
      return {
        kind: "threshold_not_met" as const,
        validShares: totalValidShares,
        requiredShares: ceremony.required_shares,
      };
    }

    const burnGraceSeconds = tx.burn_after_view
      ? computeBurnGraceSeconds(tx.chunk_count)
      : null;

    await client.query(
      `UPDATE transfers
       SET download_count = download_count + 1,
           status = CASE WHEN burn_after_view THEN 'burned' ELSE status END,
           burn_grace_until = CASE
             WHEN burn_after_view THEN NOW() + make_interval(secs => $2)
             ELSE burn_grace_until
           END
       WHERE id = $1`,
      [tx.id, burnGraceSeconds ?? 0],
    );

    await insertAuditEvent(client, {
      transferId: tx.id,
      actorUserId: session.user.id,
      eventType: "downloaded",
      ipHash,
    });

    await client.query(`DELETE FROM quorum_ceremonies WHERE id = $1`, [
      ceremony.id,
    ]);

    return {
      kind: "ok" as const,
      row: tx,
      requiredShares: ceremony.required_shares,
      initiatorEnvelope,
      approvals: approvalsRes.rows,
    };
  });

  if (outcome.kind === "unavailable") {
    if (outcome.expiredChunkCount !== null) {
      void purgeExpiredQuorumTransfer(
        transferId,
        outcome.expiredChunkCount,
        outcome.storageOrgId,
        ipHash,
      );
    }
    return unavailableResponse();
  }

  if (outcome.kind === "mfa_required") {
    return outcome.response;
  }

  if (outcome.kind === "error") {
    return jsonNoStore({ error: outcome.error }, outcome.status);
  }

  if (outcome.kind === "threshold_not_met") {
    return jsonNoStore(
      {
        error: `Quorum threshold not met (${outcome.validShares}/${outcome.requiredShares} active approvals).`,
        code: "QUORUM_THRESHOLD_NOT_MET",
        valid_shares: outcome.validShares,
        required_shares: outcome.requiredShares,
      },
      409,
    );
  }

  const downloadUrls = await createPresignedGetUrls(
    outcome.row.id,
    outcome.row.chunk_count,
    outcome.row.storage_org_id,
  );

  return jsonNoStore({
    transfer_uuid: outcome.row.id,
    required_shares: outcome.requiredShares,
    encrypted_metadata: encodeBase64Url(
      new Uint8Array(outcome.row.encrypted_metadata),
    ),
    initiator_envelope: {
      ephemeral_public_key: encodeBase64Url(
        new Uint8Array(outcome.initiatorEnvelope.ephemeral_public_key),
      ),
      wrapped_share: encodeBase64Url(
        new Uint8Array(outcome.initiatorEnvelope.wrapped_mtk),
      ),
      share_index: outcome.initiatorEnvelope.share_index,
      recipient_key_version:
        outcome.initiatorEnvelope.recipient_key_version ?? 1,
    },
    approvals: outcome.approvals.map((a) => ({
      approver_user_id: a.approver_user_id,
      share_index: a.share_index,
      ephemeral_public_key: encodeBase64Url(
        new Uint8Array(a.ephemeral_public_key),
      ),
      rewrapped_share: encodeBase64Url(new Uint8Array(a.rewrapped_share)),
    })),
    chunk_count: outcome.row.chunk_count,
    total_size_bytes: Number(outcome.row.total_size_bytes),
    burn_after_view: outcome.row.burn_after_view,
    ...(outcome.row.burn_after_view
      ? { burn_token: createBurnToken(outcome.row.id) }
      : {}),
    expires_at: outcome.row.expires_at.toISOString(),
    download_urls: downloadUrls,
  });
}
