import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { createPresignedGetUrls, deleteTransferChunks } from "@/lib/storage/s3";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface LockedTransferRow {
  id: string;
  recipient_id: string | null;
  organization_id: string | null;
  direction: string;
  encrypted_metadata: Buffer;
  ephemeral_public_key: Buffer | null;
  wrapped_mtk: Buffer | null;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  status: string;
  expires_at: Date;
}

async function purgeExpiredInbound(
  transferId: string,
  chunkCount: number,
  ipHash: string,
): Promise<void> {
  try {
    await deleteTransferChunks(transferId, chunkCount);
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

  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const txRes = await client.query<LockedTransferRow>(
      `SELECT
         t.id,
         t.recipient_id,
         d.organization_id,
         t.direction,
         t.encrypted_metadata,
         t.ephemeral_public_key,
         t.wrapped_mtk,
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
      return { kind: "unavailable" as const, expiredChunkCount: null };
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

      if (tx.status !== "active") {
        return { kind: "unavailable" as const, expiredChunkCount: null };
      }

      if (tx.expires_at.getTime() <= Date.now()) {
        await client.query(
          `UPDATE transfers SET status = 'expired' WHERE id = $1`,
          [tx.id],
        );
        return { kind: "unavailable" as const, expiredChunkCount: tx.chunk_count };
      }

      const envelopeRes = await client.query<{
        ephemeral_public_key: Buffer;
        wrapped_mtk: Buffer;
      }>(
        `SELECT ephemeral_public_key, wrapped_mtk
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

      await client.query(
        `UPDATE transfers
         SET download_count = download_count + 1,
             status = CASE WHEN burn_after_view THEN 'burned' ELSE status END
         WHERE id = $1`,
        [tx.id],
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
        row: {
          ...tx,
          ephemeral_public_key: envelope.ephemeral_public_key,
          wrapped_mtk: envelope.wrapped_mtk,
        },
      };
    }

    if (tx.recipient_id !== session.user.id || tx.status !== "active") {
      return { kind: "unavailable" as const, expiredChunkCount: null };
    }

    if (tx.expires_at.getTime() <= Date.now()) {
      await client.query(
        `UPDATE transfers SET status = 'expired' WHERE id = $1`,
        [tx.id],
      );
      return { kind: "unavailable" as const, expiredChunkCount: tx.chunk_count };
    }

    if (!tx.ephemeral_public_key || !tx.wrapped_mtk) {
      return { kind: "unavailable" as const, expiredChunkCount: null };
    }

    await client.query(
      `UPDATE transfers
       SET download_count = download_count + 1,
           status = CASE WHEN burn_after_view THEN 'burned' ELSE status END
       WHERE id = $1`,
      [tx.id],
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
      row: {
        ...tx,
        ephemeral_public_key: tx.ephemeral_public_key,
        wrapped_mtk: tx.wrapped_mtk,
      },
    };
  });

  if (outcome.kind === "forbidden") {
    return jsonNoStore({ error: outcome.error }, 403);
  }

  if (outcome.kind === "unavailable") {
    if (outcome.expiredChunkCount !== null) {
      void purgeExpiredInbound(id, outcome.expiredChunkCount, ipHash);
    }
    return unavailableResponse();
  }

  const downloadUrls = await createPresignedGetUrls(
    outcome.row.id,
    outcome.row.chunk_count,
  );

  return jsonNoStore({
    transfer_uuid: outcome.row.id,
    direction: outcome.row.direction,
    wrap_mode: outcome.wrapMode,
    envelope_user_id: outcome.envelopeUserId,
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
    expires_at: outcome.row.expires_at.toISOString(),
    download_urls: downloadUrls,
  });
}
