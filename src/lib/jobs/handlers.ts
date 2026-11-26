import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { sendEmail } from "@/lib/email/mailer";
import { hashIp } from "@/lib/security/ip-hash";
import { assertSafeWebhookTarget } from "@/lib/security/ssrf";
import {
  deleteRoomItemPrefixObjects,
  deleteRoomPrefixObjects,
  deleteTransferPrefixObjects,
} from "@/lib/storage/s3";
import { decryptWebhookSecret } from "@/lib/webhooks/secret-crypto";
import {
  computeWebhookRetryDelaySeconds,
  MAX_WEBHOOK_ATTEMPTS,
  signWebhookPayload,
} from "@/lib/webhooks/signing";

export const SUPPORTED_JOB_TYPES = [
  "reaper.sweep",
  "webhooks.dispatch",
  "email.send",
] as const;

export type SupportedJobType = (typeof SUPPORTED_JOB_TYPES)[number];

export interface ReaperSweepSummary {
  ok: true;
  purged_count: number;
  pending_orphans_purged: number;
  expired_purged: number;
  burned_purged: number;
  failed_count: number;
  otps_purged: number;
  rate_limits_purged: number;
}

export interface WebhookDispatchSummary {
  ok: true;
  claimed: number;
  delivered: number;
  failed: number;
  dead_letter: number;
}

interface ReaperCandidateRow {
  id: string;
  chunk_count: number;
  storage_org_id: string | null;
  status: "pending" | "active" | "expired" | "burned";
}

interface ClaimedDeliveryRow {
  delivery_id: string;
  webhook_id: string;
  event_type: string;
  payload_json: unknown;
  attempt_count: number;
  url: string;
  secret_ciphertext: Buffer;
}

const DISPATCH_BATCH_LIMIT = 50;
const OUTBOUND_TIMEOUT_MS = 10_000;
const MAX_ERROR_BODY_BYTES = 4096;

const emailSendPayloadSchema = z.object({
  to: z.string().email(),
  subject: z.string().min(1).max(300),
  text: z.string().min(1).max(64_000),
  html: z.string().min(1).max(128_000),
});

async function readBoundedResponseSnippet(response: Response): Promise<string> {
  if (!response.body) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < MAX_ERROR_BODY_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = MAX_ERROR_BODY_BYTES - total;
      const slice =
        value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (value.byteLength > remaining) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return Buffer.concat(chunks)
    .toString("utf8")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 300);
}

/**
 * Purges expired/orphaned/burned transfer objects and cleans expired tokens/locks.
 */
export async function runReaperSweep(): Promise<ReaperSweepSummary> {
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

  await query(`DELETE FROM pow_consumed_nonces WHERE expires_at <= NOW()`);

  await query(
    `DELETE FROM password_reset_tokens
     WHERE expires_at <= NOW() OR consumed_at IS NOT NULL`,
  );

  await query(
    `DELETE FROM email_change_tokens
     WHERE expires_at <= NOW() OR consumed_at IS NOT NULL`,
  );

  await query(`DELETE FROM quorum_ceremonies WHERE expires_at <= NOW()`);

  // Purge expired/burned exchange rooms & >24h abandoned pending room file items.
  const roomCandidates = await query<{
    id: string;
    storage_org_id: string | null;
    status: "active" | "burned" | "expired";
  }>(
    `SELECT id, storage_org_id, status
     FROM exchange_rooms
     WHERE storage_purged_at IS NULL
       AND (status = 'burned' OR expires_at <= NOW())
     ORDER BY created_at ASC
     LIMIT 50`,
  );

  for (const roomRow of roomCandidates.rows) {
    try {
      await deleteRoomPrefixObjects(roomRow.id, roomRow.storage_org_id);
      const nextRoomStatus = roomRow.status === "burned" ? "burned" : "expired";
      await withTransaction(async (client) => {
        await client.query(
          `UPDATE exchange_rooms
           SET status = $2,
               storage_purged_at = NOW(),
               encrypted_room_meta = $3
           WHERE id = $1
             AND storage_purged_at IS NULL`,
          [roomRow.id, nextRoomStatus, Buffer.alloc(0)],
        );
        await client.query(`DELETE FROM room_key_envelopes WHERE room_id = $1`, [
          roomRow.id,
        ]);
        await client.query(
          `DELETE FROM room_item_chunks
           WHERE item_id IN (SELECT id FROM room_items WHERE room_id = $1)`,
          [roomRow.id],
        );
        await client.query(
          `UPDATE room_items
           SET status = 'purged',
               encrypted_metadata = $2,
               encrypted_note = NULL
           WHERE room_id = $1`,
          [roomRow.id, Buffer.alloc(0)],
        );
      });
    } catch {
      failedCount += 1;
    }
  }

  const abandonedRoomItems = await query<{
    id: string;
    room_id: string;
    storage_org_id: string | null;
  }>(
    `SELECT ri.id, ri.room_id, er.storage_org_id
     FROM room_items ri
     JOIN exchange_rooms er ON er.id = ri.room_id
     WHERE ri.status = 'pending'
       AND ri.created_at <= NOW() - INTERVAL '24 hours'
     LIMIT 50`,
  );

  for (const abandoned of abandonedRoomItems.rows) {
    try {
      await deleteRoomItemPrefixObjects(
        abandoned.room_id,
        abandoned.id,
        abandoned.storage_org_id,
      );
      await query(
        `DELETE FROM room_items
         WHERE id = $1
           AND status = 'pending'`,
        [abandoned.id],
      );
    } catch {
      failedCount += 1;
    }
  }

  return {
    ok: true,
    purged_count: purgedCount,
    pending_orphans_purged: pendingOrphansPurged,
    expired_purged: expiredPurged,
    burned_purged: burnedPurged,
    failed_count: failedCount,
    otps_purged: otpsPurged,
    rate_limits_purged: rateLimitsPurged,
  };
}

/**
 * Claims due outbound webhook deliveries via SKIP LOCKED and dispatches them
 * strictly outside open Postgres transactions.
 */
export async function runWebhookDispatchBatch(): Promise<WebhookDispatchSummary> {
  // Short claim transaction only: lease next_attempt_at by 2 minutes and commit BEFORE any HTTP fetch.
  const claimed = await withTransaction(async (client) => {
    const dueRes = await client.query<ClaimedDeliveryRow>(
      `SELECT
         wd.id AS delivery_id,
         wd.webhook_id,
         wd.event_type,
         wd.payload_json,
         wd.attempt_count,
         w.url,
         w.secret_ciphertext
       FROM webhook_deliveries wd
       JOIN webhooks w ON w.id = wd.webhook_id
       WHERE wd.status IN ('pending', 'failed')
         AND wd.next_attempt_at <= NOW()
         AND w.active = TRUE
       ORDER BY wd.next_attempt_at ASC
       LIMIT ${DISPATCH_BATCH_LIMIT}
       FOR UPDATE OF wd SKIP LOCKED`,
    );

    if (dueRes.rows.length > 0) {
      const ids = dueRes.rows.map((row) => row.delivery_id);
      await client.query(
        `UPDATE webhook_deliveries
         SET next_attempt_at = NOW() + INTERVAL '2 minutes'
         WHERE id = ANY($1::uuid[])`,
        [ids],
      );
    }

    return dueRes.rows;
  });

  let deliveredCount = 0;
  let failedCount = 0;
  let deadLetterCount = 0;

  for (const job of claimed) {
    const nextAttemptNumber = job.attempt_count + 1;
    let statusCode: number | null = null;
    let failureReason: string | null = null;
    let succeeded = false;

    try {
      const ssrf = await assertSafeWebhookTarget(job.url);
      if (!ssrf.ok || !ssrf.normalizedUrl) {
        throw new Error(ssrf.error ?? "Webhook target blocked by SSRF check.");
      }

      const secret = await decryptWebhookSecret(
        job.webhook_id,
        new Uint8Array(job.secret_ciphertext),
      );
      const rawBody = JSON.stringify(job.payload_json);
      const signed = await signWebhookPayload(secret, rawBody);

      const response = await fetch(ssrf.normalizedUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Gateward-Webhooks/1.0",
          "X-Gateward-Event": job.event_type,
          "X-Gateward-Delivery": job.delivery_id,
          "X-Gateward-Timestamp": String(signed.timestamp),
          "X-Gateward-Signature": signed.header,
        },
        body: rawBody,
        redirect: "manual",
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      });

      statusCode = response.status;
      if (response.status >= 200 && response.status < 300) {
        await response.body?.cancel().catch(() => undefined);
        succeeded = true;
      } else if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined);
        failureReason = `HTTP ${response.status} redirect rejected by webhook SSRF policy.`;
      } else {
        const snippet = await readBoundedResponseSnippet(response);
        failureReason = snippet
          ? `HTTP ${response.status}: ${snippet}`
          : `HTTP ${response.status}`;
      }
    } catch (err) {
      failureReason =
        err instanceof Error
          ? err.message.slice(0, 300)
          : "Webhook delivery request failed.";
    }

    if (succeeded) {
      deliveredCount += 1;
      await query(
        `UPDATE webhook_deliveries
         SET status = 'delivered',
             attempt_count = $2,
             last_status_code = $3,
             last_error = NULL,
             delivered_at = NOW()
         WHERE id = $1`,
        [job.delivery_id, nextAttemptNumber, statusCode],
      );
    } else if (nextAttemptNumber >= MAX_WEBHOOK_ATTEMPTS) {
      deadLetterCount += 1;
      await query(
        `UPDATE webhook_deliveries
         SET status = 'dead_letter',
             attempt_count = $2,
             last_status_code = $3,
             last_error = $4
         WHERE id = $1`,
        [job.delivery_id, nextAttemptNumber, statusCode, failureReason],
      );
    } else {
      failedCount += 1;
      const delaySec = computeWebhookRetryDelaySeconds(nextAttemptNumber);
      await query(
        `UPDATE webhook_deliveries
         SET status = 'failed',
             attempt_count = $2,
             last_status_code = $3,
             last_error = $4,
             next_attempt_at = NOW() + make_interval(secs => $5)
         WHERE id = $1`,
        [
          job.delivery_id,
          nextAttemptNumber,
          statusCode,
          failureReason,
          delaySec,
        ],
      );
    }
  }

  return {
    ok: true,
    claimed: claimed.length,
    delivered: deliveredCount,
    failed: failedCount,
    dead_letter: deadLetterCount,
  };
}

/**
 * Executes an async email retry job without exposing recipient PII in errors.
 */
export async function runEmailSendJob(payload: unknown): Promise<void> {
  const parsed = emailSendPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("Invalid email.send job payload.");
  }

  try {
    await sendEmail(parsed.data);
  } catch {
    throw new Error("SMTP email delivery failed.");
  }
}

export async function dispatchBackgroundJobHandler(
  jobType: string,
  payload: unknown,
): Promise<void> {
  switch (jobType) {
    case "reaper.sweep":
      await runReaperSweep();
      return;
    case "webhooks.dispatch":
      await runWebhookDispatchBatch();
      return;
    case "email.send":
      await runEmailSendJob(payload);
      return;
    default:
      throw new Error(`Unsupported background job type: ${jobType}`);
  }
}
