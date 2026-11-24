import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import { hashIp } from "@/lib/security/ip-hash";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ReaperCandidateRow {
  id: string;
  chunk_count: number;
  storage_org_id: string | null;
  status: "pending" | "active" | "expired" | "burned";
}

export async function POST(request: Request): Promise<Response> {
  if (!verifyCronBearerToken(request.headers.get("authorization"))) {
    return jsonNoStore({ error: "Unauthorized." }, 401);
  }

  const candidates = await query<ReaperCandidateRow>(
    `SELECT id, chunk_count, storage_org_id, status
     FROM transfers
     WHERE storage_purged_at IS NULL
       AND (
         (status = 'pending' AND (created_at <= NOW() - INTERVAL '24 hours' OR expires_at <= NOW()))
         OR (status = 'active' AND expires_at <= NOW())
         OR status = 'expired'
         OR (status = 'burned' AND (burn_grace_until IS NULL OR burn_grace_until <= NOW()))
       )
     ORDER BY created_at ASC
     LIMIT 100`,
  );

  const reaperIpHash = hashIp("internal-reaper");
  let purgedCount = 0;
  let pendingOrphansPurged = 0;
  let expiredPurged = 0;
  let burnedPurged = 0;
  let failedCount = 0;

  for (const row of candidates.rows) {
    try {
      await deleteTransferPrefixObjects(row.id, row.storage_org_id);
      const nextStatus = row.status === "burned" ? "burned" : "expired";

      const updated = await withTransaction(async (client) => {
        const res = await client.query<{ id: string }>(
          `UPDATE transfers
           SET status = $2,
               storage_purged_at = NOW(),
               burn_grace_until = NULL,
               server_key_share = NULL
           WHERE id = $1
             AND storage_purged_at IS NULL
           RETURNING id`,
          [row.id, nextStatus],
        );

        await client.query(
          `DELETE FROM transfer_chunks WHERE transfer_id = $1`,
          [row.id],
        );
        await client.query(
          `DELETE FROM transfer_otps WHERE transfer_id = $1`,
          [row.id],
        );
        await client.query(
          `DELETE FROM transfer_key_envelopes WHERE transfer_id = $1`,
          [row.id],
        );
        await client.query(
          `DELETE FROM quorum_ceremonies WHERE transfer_id = $1`,
          [row.id],
        );
        if (nextStatus === "expired") {
          await client.query(
            `DELETE FROM transfer_acknowledgements WHERE transfer_id = $1`,
            [row.id],
          );
        }

        if (res.rowCount === 1) {
          await insertAuditEvent(client, {
            transferId: row.id,
            eventType: "expired_purged",
            ipHash: reaperIpHash,
          });
        }

        return res.rowCount === 1;
      });

      if (updated) {
        purgedCount += 1;
        if (row.status === "pending") {
          pendingOrphansPurged += 1;
        } else if (row.status === "burned") {
          burnedPurged += 1;
        } else {
          expiredPurged += 1;
        }
      }
    } catch {
      failedCount += 1;
    }
  }

  await query(
    `UPDATE transfers
     SET server_key_share = NULL
     WHERE server_key_share IS NOT NULL
       AND (status IN ('expired', 'burned') OR expires_at <= NOW())`,
  );

  await query(
    `DELETE FROM transfer_key_envelopes
     WHERE transfer_id IN (
       SELECT id
       FROM transfers
       WHERE status IN ('expired', 'burned') OR expires_at <= NOW()
     )`,
  );

  await query(
    `DELETE FROM transfer_acknowledgements
     WHERE transfer_id IN (
       SELECT id
       FROM transfers
       WHERE status = 'expired' OR expires_at <= NOW()
     )`,
  );

  const expiredOtpsRes = await query(
    `DELETE FROM transfer_otps WHERE expires_at <= NOW()`,
  );
  const otpsPurged = expiredOtpsRes.rowCount ?? 0;

  const expiredRateLimitsRes = await query(
    `DELETE FROM rate_limits WHERE expires_at <= NOW()`,
  );
  const rateLimitsPurged = expiredRateLimitsRes.rowCount ?? 0;

  await query(`DELETE FROM quorum_ceremonies WHERE expires_at <= NOW()`);

  return jsonNoStore({
    ok: true,
    purged_count: purgedCount,
    pending_orphans_purged: pendingOrphansPurged,
    expired_purged: expiredPurged,
    burned_purged: burnedPurged,
    failed_count: failedCount,
    otps_purged: otpsPurged,
    rate_limits_purged: rateLimitsPurged,
  });
}
