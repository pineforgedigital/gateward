import { getCurrentSession } from "@/lib/auth/session";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { deleteTransferChunks } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface OwnedTransferRow {
  id: string;
  chunk_count: number;
  status: string;
  storage_purged_at: Date | null;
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
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  const lookup = await query<OwnedTransferRow>(
    `SELECT id, chunk_count, status, storage_purged_at
     FROM transfers
     WHERE id = $1
       AND (sender_id = $2 OR recipient_id = $2)
     LIMIT 1`,
    [id, session.user.id],
  );

  const row = lookup.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Transfer not found." }, 404);
  }

  if (row.status === "burned" && row.storage_purged_at !== null) {
    return jsonNoStore({
      transfer_uuid: row.id,
      status: "burned",
      purged: true,
      storage_purged_at: row.storage_purged_at.toISOString(),
    });
  }

  // Immediately revoke access and shred server key share before deleting S3 chunks.
  const marked = await query<{ status: string }>(
    `UPDATE transfers
     SET status = 'burned',
         server_key_share = NULL
     WHERE id = $1
       AND (sender_id = $2 OR recipient_id = $2)
       AND status IN ('pending', 'active', 'burned')
     RETURNING status`,
    [row.id, session.user.id],
  );

  if (marked.rowCount === 0) {
    return jsonNoStore(
      { error: "Transfer has already expired and cannot be manually burned." },
      409,
    );
  }

  await deleteTransferChunks(row.id, row.chunk_count);

  const ipHash = hashClientIp(request);
  const purgedAt = await withTransaction(async (client) => {
    const updated = await client.query<{ storage_purged_at: Date }>(
      `UPDATE transfers
       SET storage_purged_at = COALESCE(storage_purged_at, NOW()),
           server_key_share = NULL
       WHERE id = $1
       RETURNING storage_purged_at`,
      [row.id],
    );

    await client.query(`DELETE FROM transfer_otps WHERE transfer_id = $1`, [
      row.id,
    ]);

    if (row.storage_purged_at === null) {
      await insertAuditEvent(client, {
        transferId: row.id,
        actorUserId: session.user.id,
        eventType: "burned_manual",
        ipHash,
      });
    }

    return updated.rows[0]?.storage_purged_at ?? new Date();
  });

  return jsonNoStore({
    transfer_uuid: row.id,
    status: "burned",
    purged: true,
    storage_purged_at: purgedAt.toISOString(),
  });
}
