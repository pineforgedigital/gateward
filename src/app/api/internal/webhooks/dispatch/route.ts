import { query, withTransaction } from "@/lib/db";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import { assertSafeWebhookTarget } from "@/lib/security/ssrf";
import { jsonNoStore } from "@/lib/transfers/responses";
import { decryptWebhookSecret } from "@/lib/webhooks/secret-crypto";
import {
  computeWebhookRetryDelaySeconds,
  MAX_WEBHOOK_ATTEMPTS,
  signWebhookPayload,
} from "@/lib/webhooks/signing";

export const dynamic = "force-dynamic";

const DISPATCH_BATCH_LIMIT = 50;
const OUTBOUND_TIMEOUT_MS = 10_000;
const MAX_ERROR_BODY_BYTES = 4096;

interface ClaimedDeliveryRow {
  delivery_id: string;
  webhook_id: string;
  event_type: string;
  payload_json: unknown;
  attempt_count: number;
  url: string;
  secret_ciphertext: Buffer;
}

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
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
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

export async function POST(request: Request): Promise<Response> {
  if (!verifyCronBearerToken(request.headers.get("authorization"))) {
    return jsonNoStore({ error: "Unauthorized." }, 401);
  }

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

  return jsonNoStore({
    ok: true,
    claimed: claimed.length,
    delivered: deliveredCount,
    failed: failedCount,
    dead_letter: deadLetterCount,
  });
}
