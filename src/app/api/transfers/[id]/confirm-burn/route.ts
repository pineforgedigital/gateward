import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { dispatchTransferBurnedNotification } from "@/lib/email/notifications";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
import { verifyBurnToken } from "@/lib/transfers/burn-token";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

const confirmBurnSchema = z.object({
  burn_token: z.string().min(1).max(512),
});

interface BurnStatusRow {
  sender_id: string | null;
  burn_after_view: boolean;
  max_downloads: number | null;
  storage_org_id: string | null;
  status: string;
  storage_purged_at: Date | null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.transferConfirmBurn,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  let rawBody: unknown = null;
  try {
    const bodyText = await request.text();
    if (bodyText.trim().length > 0) {
      rawBody = JSON.parse(bodyText);
    }
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsedBody = confirmBurnSchema.safeParse(rawBody);
  if (!parsedBody.success || !verifyBurnToken(parsedBody.data.burn_token, id)) {
    return jsonNoStore(
      {
        error: "Valid burn confirmation token is required.",
        code: "INVALID_BURN_TOKEN",
      },
      403,
    );
  }

  const lookup = await query<BurnStatusRow>(
    `SELECT sender_id, burn_after_view, max_downloads, storage_org_id, status, storage_purged_at
     FROM transfers
     WHERE id = $1
     LIMIT 1`,
    [id],
  );

  const row = lookup.rows[0];
  if (
    !row ||
    row.status !== "burned" ||
    (!row.burn_after_view && row.max_downloads === null)
  ) {
    return jsonNoStore(
      { error: "Transfer is not eligible for burn purge." },
      409,
    );
  }

  if (row.storage_purged_at !== null) {
    return jsonNoStore({ purged: true });
  }

  await deleteTransferPrefixObjects(id, row.storage_org_id);

  const ipHash = hashClientIp(request);
  const purgedNow = await withTransaction(async (client) => {
    const purged = await client.query<{ id: string }>(
      `UPDATE transfers
       SET storage_purged_at = NOW(),
           burn_grace_until = NULL,
           server_key_share = NULL
       WHERE id = $1
         AND storage_purged_at IS NULL
       RETURNING id`,
      [id],
    );

    await client.query(`DELETE FROM transfer_chunks WHERE transfer_id = $1`, [
      id,
    ]);
    await client.query(`DELETE FROM transfer_otps WHERE transfer_id = $1`, [
      id,
    ]);

    if (purged.rowCount === 1) {
      await insertAuditEvent(client, {
        transferId: id,
        eventType: "burned_auto",
        ipHash,
      });
      return true;
    }
    return false;
  });

  if (purgedNow && row.sender_id) {
    dispatchTransferBurnedNotification({
      request,
      senderId: row.sender_id,
      transferId: id,
      reason: row.burn_after_view ? "burn_after_view" : "max_downloads_reached",
    });
  }

  return jsonNoStore({ purged: true });
}
