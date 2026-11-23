import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { hashClientIp } from "@/lib/security/ip-hash";
import { createPresignedGetUrls, deleteTransferChunks } from "@/lib/storage/s3";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface InboundDecryptRow {
  id: string;
  direction: "inbound_dropbox" | "contact_drop";
  encrypted_metadata: Buffer;
  ephemeral_public_key: Buffer;
  wrapped_mtk: Buffer;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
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
      const updated = await client.query<{ id: string }>(
        `UPDATE transfers
         SET storage_purged_at = NOW()
         WHERE id = $1
           AND storage_purged_at IS NULL
         RETURNING id`,
        [transferId],
      );
      if (updated.rowCount === 1) {
        await client.query(
          `INSERT INTO audit_events (transfer_id, event_type, ip_hash)
           VALUES ($1, 'expired_purged', $2)`,
          [transferId, ipHash],
        );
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
    const activeRes = await client.query<InboundDecryptRow>(
      `UPDATE transfers
       SET download_count = download_count + 1,
           status = CASE WHEN burn_after_view THEN 'burned' ELSE status END
       WHERE id = $1
         AND recipient_id = $2
         AND direction IN ('inbound_dropbox', 'contact_drop')
         AND status = 'active'
         AND expires_at > NOW()
         AND ephemeral_public_key IS NOT NULL
         AND wrapped_mtk IS NOT NULL
       RETURNING
         id,
         direction,
         encrypted_metadata,
         ephemeral_public_key,
         wrapped_mtk,
         chunk_count,
         total_size_bytes,
         burn_after_view,
         expires_at`,
      [id, session.user.id],
    );

    const activeRow = activeRes.rows[0];
    if (activeRow) {
      await client.query(
        `INSERT INTO audit_events (transfer_id, actor_user_id, event_type, ip_hash)
         VALUES ($1, $2, 'downloaded', $3)`,
        [activeRow.id, session.user.id, ipHash],
      );
      return { kind: "active" as const, row: activeRow };
    }

    const expiredRes = await client.query<{ chunk_count: number }>(
      `UPDATE transfers
       SET status = 'expired'
       WHERE id = $1
         AND recipient_id = $2
         AND direction IN ('inbound_dropbox', 'contact_drop')
         AND status = 'active'
         AND expires_at <= NOW()
       RETURNING chunk_count`,
      [id, session.user.id],
    );

    const expiredRow = expiredRes.rows[0];
    return {
      kind: "unavailable" as const,
      expiredChunkCount: expiredRow ? expiredRow.chunk_count : null,
    };
  });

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
