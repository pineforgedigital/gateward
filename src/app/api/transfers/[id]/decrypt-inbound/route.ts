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
  recipient_id: string | null;
  organization_id: string | null;
  quorum_threshold: number | null;
  storage_org_id: string | null;
  direction: string;
  encrypted_metadata: Buffer;
  ephemeral_public_key: Buffer | null;
  wrapped_mtk: Buffer | null;
  recipient_key_version: number | null;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  status: string;
  expires_at: Date;
}

async function purgeExpiredInbound(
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
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return unavailableResponse();
  }

  const limited = await enforceUserRateLimit(session.user.id, RATE_LIMITS.reveal);
  if (limited) return limited;

  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const txRes = await client.query<LockedTransferRow>(
      `SELECT
         t.id,
         t.recipient_id,
         d.organization_id,
         d.quorum_threshold,
         t.storage_org_id,
         t.direction,
         t.encrypted_metadata,
         t.ephemeral_public_key,
         t.wrapped_mtk,
         t.recipient_key_version,
         t.chunk_count,
         t.total_size_bytes,
         t.burn_after_view,
         t.status,
         t.expires_at
       FROM transfers t
       LEFT JOIN dropboxes d ON d.id = t.dropbox_id
       WHERE t.id = $1
       FOR UPDATE OF t`,
      [id],
    );

    const tx = txRes.rows[0];
    if (
      !tx ||
      (tx.direction !== "inbound_dropbox" && tx.direction !== "contact_drop")
    ) {
      return {
        kind: "unavailable" as const,
        expiredChunkCount: null,
        storageOrgId: null,
      };
    }

    if (tx.organization_id !== null) {
      const memberRes = await client.query<{ status: string }>(
        `SELECT status
         FROM organization_members
         WHERE organization_id = $1
           AND user_id = $2
         LIMIT 1`,
        [tx.organization_id, session.user.id],
      );
      const member = memberRes.rows[0];
      if (!member || member.status !== "active") {
        return {
          kind: "forbidden" as const,
          error:
            "Active organization membership is required to decrypt this team dropbox submission.",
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

      if (tx.quorum_threshold !== null && tx.quorum_threshold >= 2) {
        return {
          kind: "quorum_required" as const,
          quorumThreshold: tx.quorum_threshold,
        };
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

      const envelopeRes = await client.query<{
        ephemeral_public_key: Buffer;
        wrapped_mtk: Buffer;
        recipient_key_version: number | null;
      }>(
        `SELECT ephemeral_public_key, wrapped_mtk, recipient_key_version
         FROM transfer_key_envelopes
         WHERE transfer_id = $1
           AND user_id = $2
         LIMIT 1`,
        [tx.id, session.user.id],
      );
      const envelope = envelopeRes.rows[0];
      if (!envelope) {
        return {
          kind: "forbidden" as const,
          error:
            "No key envelope exists for your account on this submission (uploaded before your membership became active).",
        };
      }

      const burnGraceSeconds = tx.burn_after_view
        ? computeBurnGraceSeconds(tx.chunk_count)
        : 0;

      await client.query(
        `UPDATE transfers
         SET download_count = download_count + 1,
             status = CASE WHEN burn_after_view THEN 'burned' ELSE status END,
             burn_grace_until = CASE
               WHEN burn_after_view THEN NOW() + make_interval(secs => $2::int)
               ELSE burn_grace_until
             END
         WHERE id = $1`,
        [tx.id, burnGraceSeconds],
      );

      await insertAuditEvent(client, {
        transferId: tx.id,
        actorUserId: session.user.id,
        eventType: "downloaded",
        ipHash,
      });

      return {
        kind: "active" as const,
        wrapMode: "member" as const,
        envelopeUserId: session.user.id,
        recipientKeyVersion: envelope.recipient_key_version ?? 1,
        row: {
          ...tx,
          ephemeral_public_key: envelope.ephemeral_public_key,
          wrapped_mtk: envelope.wrapped_mtk,
        },
      };
    }

    if (tx.recipient_id !== session.user.id || tx.status !== "active") {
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

    if (!tx.ephemeral_public_key || !tx.wrapped_mtk) {
      return {
        kind: "unavailable" as const,
        expiredChunkCount: null,
        storageOrgId: null,
      };
    }

    const burnGraceSeconds = tx.burn_after_view
      ? computeBurnGraceSeconds(tx.chunk_count)
      : 0;

    await client.query(
      `UPDATE transfers
       SET download_count = download_count + 1,
           status = CASE WHEN burn_after_view THEN 'burned' ELSE status END,
           burn_grace_until = CASE
             WHEN burn_after_view THEN NOW() + make_interval(secs => $2::int)
             ELSE burn_grace_until
           END
       WHERE id = $1`,
      [tx.id, burnGraceSeconds],
    );

    await insertAuditEvent(client, {
      transferId: tx.id,
      actorUserId: session.user.id,
      eventType: "downloaded",
      ipHash,
    });

    return {
      kind: "active" as const,
      wrapMode: "recipient" as const,
      envelopeUserId: null,
      recipientKeyVersion: tx.recipient_key_version ?? 1,
      row: {
        ...tx,
        ephemeral_public_key: tx.ephemeral_public_key,
        wrapped_mtk: tx.wrapped_mtk,
      },
    };
  });

  if (outcome.kind === "mfa_required") {
    return outcome.response;
  }

  if (outcome.kind === "quorum_required") {
    return jsonNoStore(
      {
        error: "Quorum approval ceremony is required to decrypt this submission.",
        code: "QUORUM_REQUIRED",
        quorum_threshold: outcome.quorumThreshold,
      },
      403,
    );
  }

  if (outcome.kind === "forbidden") {
    return jsonNoStore({ error: outcome.error }, 403);
  }

  if (outcome.kind === "unavailable") {
    if (outcome.expiredChunkCount !== null) {
      void purgeExpiredInbound(
        id,
        outcome.expiredChunkCount,
        outcome.storageOrgId,
        ipHash,
      );
    }
    return unavailableResponse();
  }

  const downloadUrls = await createPresignedGetUrls(
    outcome.row.id,
    outcome.row.chunk_count,
    outcome.row.storage_org_id,
  );

  return jsonNoStore({
    transfer_uuid: outcome.row.id,
    direction: outcome.row.direction,
    wrap_mode: outcome.wrapMode,
    envelope_user_id: outcome.envelopeUserId,
    recipient_key_version: outcome.recipientKeyVersion,
    encrypted_metadata: encodeBase64Url(
      new Uint8Array(outcome.row.encrypted_metadata),
    ),
    ephemeral_public_key: encodeBase64Url(
      new Uint8Array(outcome.row.ephemeral_public_key),
    ),
    wrapped_mtk: encodeBase64Url(new Uint8Array(outcome.row.wrapped_mtk)),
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
