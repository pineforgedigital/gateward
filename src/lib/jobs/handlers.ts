import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { sendEmail } from "@/lib/email/mailer";
import { dispatchExpirySummaryNotification } from "@/lib/email/notifications";
import { renderExpiryReminderEmail } from "@/lib/email/templates";
import { getSystemSettings } from "@/lib/operator/settings";
import {
  evaluateChecklistChaseState,
  isDropboxReminderEligible,
  isTransferReminderEligible,
  scrubReminderEmailOnTarget,
} from "@/lib/reminders";
import { hashIp } from "@/lib/security/ip-hash";
import {
  assertSafeWebhookTarget,
  sendPinnedHttpRequest,
} from "@/lib/security/ssrf";
import { runSentinelSweep } from "@/lib/sentinel/watchdogs";
import {
  deleteRoomItemPrefixObjects,
  deleteRoomPrefixObjects,
  deleteTransferPrefixObjects,
} from "@/lib/storage/s3";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";
import { decryptWebhookSecret } from "@/lib/webhooks/secret-crypto";
import {
  computeWebhookRetryDelaySeconds,
  MAX_WEBHOOK_ATTEMPTS,
  signWebhookPayload,
} from "@/lib/webhooks/signing";

export const SUPPORTED_JOB_TYPES = [
  "reaper.sweep",
  "webhooks.dispatch",
  "sentinel.sweep",
  "email.send",
  "reminder.send",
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
  background_jobs_pruned: number;
  sessions_pruned: number;
  webauthn_challenges_pruned: number;
  recovery_challenges_pruned: number;
  sandbox_sessions_pruned: number;
  webhook_deliveries_pruned: number;
  billing_events_pruned: number;
  signup_email_otps_pruned: number;
  mfa_login_challenges_pruned: number;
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

const DISPATCH_BATCH_LIMIT = 20;
const WEBHOOK_DISPATCH_CONCURRENCY = 5;
export const WEBHOOK_MAX_CONCURRENCY_PER_HOST = 2;
const PRUNE_BATCH_LIMIT = 5000;
const OUTBOUND_TIMEOUT_MS = 10_000;
const MAX_ERROR_BODY_BYTES = 4096;
export const REAPER_STORAGE_DELETE_TIMEOUT_MS = 15_000;
export const REAPER_DELETE_CONCURRENCY = 5;

function extractWebhookHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase() || rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Runs async work across `items` with a bounded global worker pool AND a strict
 * per-host concurrency cap so bursts to one tenant endpoint cannot monopolize slots
 * or overwhelm a single downstream host.
 */
export async function runWithHostConcurrency<T, R>(
  items: readonly T[],
  totalConcurrency: number,
  maxPerHost: number,
  getHost: (item: T) => string,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const poolLimit = Math.min(items.length, Math.max(1, Math.floor(totalConcurrency)));
  const hostLimit = Math.max(1, Math.floor(maxPerHost));
  const results = new Array<R>(items.length);
  const pendingIndices = items.map((_, i) => i);
  const activePerHost = new Map<string, number>();
  let inFlight = 0;
  let completedCount = 0;
  let settled = false;

  return new Promise<R[]>((resolve, reject) => {
    const pickNext = (): { idx: number; host: string } | null => {
      for (let pos = 0; pos < pendingIndices.length; pos += 1) {
        const idx = pendingIndices[pos]!;
        const host = getHost(items[idx]!);
        const current = activePerHost.get(host) ?? 0;
        if (current < hostLimit) {
          pendingIndices.splice(pos, 1);
          activePerHost.set(host, current + 1);
          return { idx, host };
        }
      }
      return null;
    };

    const pump = (): void => {
      if (settled) {
        return;
      }
      while (inFlight < poolLimit && pendingIndices.length > 0) {
        const next = pickNext();
        if (!next) {
          break;
        }
        inFlight += 1;
        void Promise.resolve()
          .then(() => worker(items[next.idx]!))
          .then(
            (res) => {
              results[next.idx] = res;
              inFlight -= 1;
              const remainingHost = (activePerHost.get(next.host) ?? 1) - 1;
              if (remainingHost <= 0) {
                activePerHost.delete(next.host);
              } else {
                activePerHost.set(next.host, remainingHost);
              }
              completedCount += 1;
              if (completedCount === items.length) {
                settled = true;
                resolve(results);
              } else {
                pump();
              }
            },
            (err) => {
              if (!settled) {
                settled = true;
                reject(err);
              }
            },
          );
      }
    };

    pump();
  });
}

async function withWallClockTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Reaper timed out after ${timeoutMs}ms (${label})`));
    }, timeoutMs);
    timer.unref?.();
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Runs async work across `items` with a bounded worker pool so slow/failing
 * targets do not block unrelated items in the batch.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const poolSize = Math.min(items.length, Math.max(1, Math.floor(concurrency)));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]!);
    }
  }

  await Promise.all(Array.from({ length: poolSize }, () => runWorker()));
  return results;
}

const emailSendPayloadSchema = z.object({
  to: z.string().email(),
  subject: z.string().min(1).max(300),
  text: z.string().min(1).max(64_000),
  html: z.string().min(1).max(128_000),
});

/**
 * Purges expired/orphaned/burned transfer objects and cleans expired tokens/locks.
 */
export async function runReaperSweep(options?: {
  storageDeleteTimeoutMs?: number;
}): Promise<ReaperSweepSummary> {
  const storageDeleteTimeoutMs =
    typeof options?.storageDeleteTimeoutMs === "number" &&
    Number.isFinite(options.storageDeleteTimeoutMs) &&
    options.storageDeleteTimeoutMs > 0
      ? options.storageDeleteTimeoutMs
      : REAPER_STORAGE_DELETE_TIMEOUT_MS;

  const reaperIpHash = hashIp("internal-reaper");
  const failedByosBuckets = new Set<string>();
  let purgedCount = 0;
  let pendingOrphansPurged = 0;
  let expiredPurged = 0;
  let burnedPurged = 0;
  let failedCount = 0;

  async function runIsolatedCleanup<T>(
    fn: () => Promise<T>,
    fallback: T,
  ): Promise<T> {
    try {
      return await fn();
    } catch {
      failedCount += 1;
      return fallback;
    }
  }

  const candidateRows = await runIsolatedCleanup<ReaperCandidateRow[]>(
    async () => {
      const res = await query<ReaperCandidateRow>(
        `WITH ranked_candidates AS (
           SELECT
             id,
             chunk_count,
             storage_org_id,
             status,
             created_at,
             ROW_NUMBER() OVER (
               PARTITION BY COALESCE(storage_org_id::text, '__default__')
               ORDER BY created_at ASC
             ) AS bucket_rank
           FROM transfers
           WHERE storage_purged_at IS NULL
             AND (
               (status = 'pending' AND (created_at <= NOW() - INTERVAL '4 hours' OR expires_at <= NOW()))
               OR (status = 'active' AND expires_at <= NOW())
               OR status = 'expired'
               OR (status = 'burned' AND (burn_grace_until IS NULL OR burn_grace_until <= NOW()))
             )
         )
         SELECT id, chunk_count, storage_org_id, status
         FROM ranked_candidates
         ORDER BY bucket_rank ASC, created_at ASC
         LIMIT 100`,
      );
      return res.rows;
    },
    [],
  );

  await runWithConcurrency(
    candidateRows,
    REAPER_DELETE_CONCURRENCY,
    async (row) => {
      if (row.storage_org_id && failedByosBuckets.has(row.storage_org_id)) {
        failedCount += 1;
        return;
      }

      try {
        await withWallClockTimeout(
          deleteTransferPrefixObjects(row.id, row.storage_org_id, {
            timeoutMs: storageDeleteTimeoutMs,
          }),
          storageDeleteTimeoutMs,
          `transfer:${row.id}`,
        );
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
        if (row.storage_org_id) {
          failedByosBuckets.add(row.storage_org_id);
        }
        failedCount += 1;
      }
    },
  );

  await runIsolatedCleanup(
    () =>
      query(
        `UPDATE transfers
         SET server_key_share = NULL
         WHERE server_key_share IS NOT NULL
           AND (status IN ('expired', 'burned') OR expires_at <= NOW())`,
      ),
    undefined,
  );

  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM transfer_key_envelopes tke
         WHERE EXISTS (
           SELECT 1
           FROM transfers t
           WHERE t.id = tke.transfer_id
             AND (t.status IN ('expired', 'burned') OR t.expires_at <= NOW())
         )`,
      ),
    undefined,
  );

  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM transfer_acknowledgements ta
         WHERE EXISTS (
           SELECT 1
           FROM transfers t
           WHERE t.id = ta.transfer_id
             AND (t.status = 'expired' OR t.expires_at <= NOW())
         )`,
      ),
    undefined,
  );

  const otpsPurged = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM transfer_otps
       WHERE ctid IN (
         SELECT ctid
         FROM transfer_otps
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  const rateLimitsPurged = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM rate_limits
       WHERE ctid IN (
         SELECT ctid
         FROM rate_limits
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM pow_consumed_nonces
         WHERE ctid IN (
           SELECT ctid
           FROM pow_consumed_nonces
           WHERE expires_at <= NOW()
           LIMIT ${PRUNE_BATCH_LIMIT}
         )`,
      ),
    undefined,
  );

  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM password_reset_tokens
         WHERE ctid IN (
           SELECT ctid
           FROM password_reset_tokens
           WHERE expires_at <= NOW()
           LIMIT ${PRUNE_BATCH_LIMIT}
         )`,
      ),
    undefined,
  );
  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM password_reset_tokens
         WHERE ctid IN (
           SELECT ctid
           FROM password_reset_tokens
           WHERE consumed_at IS NOT NULL
           LIMIT ${PRUNE_BATCH_LIMIT}
         )`,
      ),
    undefined,
  );

  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM email_change_tokens
         WHERE ctid IN (
           SELECT ctid
           FROM email_change_tokens
           WHERE expires_at <= NOW()
           LIMIT ${PRUNE_BATCH_LIMIT}
         )`,
      ),
    undefined,
  );
  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM email_change_tokens
         WHERE ctid IN (
           SELECT ctid
           FROM email_change_tokens
           WHERE consumed_at IS NOT NULL
           LIMIT ${PRUNE_BATCH_LIMIT}
         )`,
      ),
    undefined,
  );

  await runIsolatedCleanup(
    () =>
      query(
        `DELETE FROM quorum_ceremonies
         WHERE ctid IN (
           SELECT ctid
           FROM quorum_ceremonies
           WHERE expires_at <= NOW()
           LIMIT ${PRUNE_BATCH_LIMIT}
         )`,
      ),
    undefined,
  );

  // Bounded operational pruning for all 8 utility/queue tables (H-9, M-10, C-3).
  const sandboxSessionsPruned = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM operator_sandbox_sessions
       WHERE ctid IN (
         SELECT ctid
         FROM operator_sandbox_sessions
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  const sessionsPruned = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM sessions
       WHERE ctid IN (
         SELECT ctid
         FROM sessions
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  const webauthnChallengesPruned = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM webauthn_challenges
       WHERE ctid IN (
         SELECT ctid
         FROM webauthn_challenges
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  const recoveryChallengesPruned = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM recovery_challenges
       WHERE ctid IN (
         SELECT ctid
         FROM recovery_challenges
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  const backgroundJobsPruned = await runIsolatedCleanup(async () => {
    const completedRes = await query(
      `DELETE FROM background_jobs
       WHERE ctid IN (
         SELECT ctid
         FROM background_jobs
         WHERE status = 'completed'
           AND completed_at <= NOW() - INTERVAL '7 days'
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    const deadLetterRes = await query(
      `DELETE FROM background_jobs
       WHERE ctid IN (
         SELECT ctid
         FROM background_jobs
         WHERE status = 'dead_letter'
           AND created_at <= NOW() - INTERVAL '30 days'
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return (completedRes.rowCount ?? 0) + (deadLetterRes.rowCount ?? 0);
  }, 0);

  const webhookDeliveriesPruned = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM webhook_deliveries
       WHERE ctid IN (
         SELECT ctid
         FROM webhook_deliveries
         WHERE status IN ('delivered', 'dead_letter')
           AND created_at <= NOW() - INTERVAL '30 days'
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  const billingEventsPruned = await runIsolatedCleanup(async () => {
    const res = await query(
      `DELETE FROM billing_webhook_events
       WHERE ctid IN (
         SELECT ctid
         FROM billing_webhook_events
         WHERE processed_at <= NOW() - INTERVAL '90 days'
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return res.rowCount ?? 0;
  }, 0);

  const signupEmailOtpsPruned = await runIsolatedCleanup(async () => {
    const expiredRes = await query(
      `DELETE FROM signup_email_otps
       WHERE ctid IN (
         SELECT ctid
         FROM signup_email_otps
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    const consumedRes = await query(
      `DELETE FROM signup_email_otps
       WHERE ctid IN (
         SELECT ctid
         FROM signup_email_otps
         WHERE consumed_at IS NOT NULL
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return (expiredRes.rowCount ?? 0) + (consumedRes.rowCount ?? 0);
  }, 0);

  const mfaLoginChallengesPruned = await runIsolatedCleanup(async () => {
    const expiredRes = await query(
      `DELETE FROM mfa_login_challenges
       WHERE ctid IN (
         SELECT ctid
         FROM mfa_login_challenges
         WHERE expires_at <= NOW()
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    const consumedRes = await query(
      `DELETE FROM mfa_login_challenges
       WHERE ctid IN (
         SELECT ctid
         FROM mfa_login_challenges
         WHERE consumed_at IS NOT NULL
         LIMIT ${PRUNE_BATCH_LIMIT}
       )`,
    );
    return (expiredRes.rowCount ?? 0) + (consumedRes.rowCount ?? 0);
  }, 0);

  // Cancel any pending dropbox reminder schedules for closed/expired dropboxes & scrub PII
  await runIsolatedCleanup(
    () =>
      query(
        `WITH cancelled_boxes AS (
           UPDATE dropbox_reminder_schedules drs
           SET status = 'cancelled',
               cancelled_at = COALESCE(drs.cancelled_at, NOW())
           FROM dropboxes d
           WHERE drs.dropbox_id = d.id
             AND drs.status = 'pending'
             AND (d.status NOT IN ('active', 'paused') OR d.expires_at <= NOW() OR d.chase_cancelled_at IS NOT NULL)
           RETURNING d.id AS dropbox_id
         )
         UPDATE dropboxes d
         SET reminder_email = NULL,
             reminder_scrubbed_at = COALESCE(d.reminder_scrubbed_at, NOW())
         WHERE d.reminder_email IS NOT NULL
           AND (
             d.status NOT IN ('active', 'paused')
             OR d.expires_at <= NOW()
             OR d.chase_cancelled_at IS NOT NULL
             OR d.id IN (SELECT dropbox_id FROM cancelled_boxes)
           )`,
      ),
    undefined,
  );

  // Purge expired/burned exchange rooms & >4h abandoned pending room file items.
  type RoomCandidateRow = {
    id: string;
    storage_org_id: string | null;
    status: "active" | "burned" | "expired";
  };
  const roomCandidateRows = await runIsolatedCleanup<RoomCandidateRow[]>(
    async () => {
      const res = await query<RoomCandidateRow>(
        `WITH ranked_rooms AS (
           SELECT
             id,
             storage_org_id,
             status,
             created_at,
             ROW_NUMBER() OVER (
               PARTITION BY COALESCE(storage_org_id::text, '__default__')
               ORDER BY created_at ASC
             ) AS bucket_rank
           FROM exchange_rooms
           WHERE storage_purged_at IS NULL
             AND (status = 'burned' OR expires_at <= NOW())
         )
         SELECT id, storage_org_id, status
         FROM ranked_rooms
         ORDER BY bucket_rank ASC, created_at ASC
         LIMIT 50`,
      );
      return res.rows;
    },
    [],
  );

  await runWithConcurrency(
    roomCandidateRows,
    REAPER_DELETE_CONCURRENCY,
    async (roomRow) => {
      if (
        roomRow.storage_org_id &&
        failedByosBuckets.has(roomRow.storage_org_id)
      ) {
        failedCount += 1;
        return;
      }

      try {
        await withWallClockTimeout(
          deleteRoomPrefixObjects(roomRow.id, roomRow.storage_org_id, {
            timeoutMs: storageDeleteTimeoutMs,
          }),
          storageDeleteTimeoutMs,
          `room:${roomRow.id}`,
        );
        const nextRoomStatus =
          roomRow.status === "burned" ? "burned" : "expired";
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
        if (roomRow.storage_org_id) {
          failedByosBuckets.add(roomRow.storage_org_id);
        }
        failedCount += 1;
      }
    },
  );

  type AbandonedRoomItemRow = {
    id: string;
    room_id: string;
    storage_org_id: string | null;
  };
  const abandonedRoomItemRows = await runIsolatedCleanup<AbandonedRoomItemRow[]>(
    async () => {
      const res = await query<AbandonedRoomItemRow>(
        `WITH ranked_items AS (
           SELECT
             ri.id,
             ri.room_id,
             er.storage_org_id,
             ri.created_at,
             ROW_NUMBER() OVER (
               PARTITION BY COALESCE(er.storage_org_id::text, '__default__')
               ORDER BY ri.created_at ASC
             ) AS bucket_rank
           FROM room_items ri
           JOIN exchange_rooms er ON er.id = ri.room_id
           WHERE ri.status = 'pending'
             AND ri.created_at <= NOW() - INTERVAL '4 hours'
         )
         SELECT id, room_id, storage_org_id
         FROM ranked_items
         ORDER BY bucket_rank ASC, created_at ASC
         LIMIT 50`,
      );
      return res.rows;
    },
    [],
  );

  await runWithConcurrency(
    abandonedRoomItemRows,
    REAPER_DELETE_CONCURRENCY,
    async (abandoned) => {
      if (
        abandoned.storage_org_id &&
        failedByosBuckets.has(abandoned.storage_org_id)
      ) {
        failedCount += 1;
        return;
      }

      try {
        await withWallClockTimeout(
          deleteRoomItemPrefixObjects(
            abandoned.room_id,
            abandoned.id,
            abandoned.storage_org_id,
            { timeoutMs: storageDeleteTimeoutMs },
          ),
          storageDeleteTimeoutMs,
          `room-item:${abandoned.id}`,
        );
        await query(
          `DELETE FROM room_items
           WHERE id = $1
             AND status = 'pending'`,
          [abandoned.id],
        );
      } catch {
        if (abandoned.storage_org_id) {
          failedByosBuckets.add(abandoned.storage_org_id);
        }
        failedCount += 1;
      }
    },
  );

  // Scrub reminder email PII from expired, consumed, or canceled targets.
  await runIsolatedCleanup(
    () =>
      query(
        `UPDATE transfers
         SET reminder_email = NULL,
             reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
         WHERE reminder_email IS NOT NULL
           AND (status <> 'active' OR download_count > 0 OR expires_at <= NOW())`,
      ),
    undefined,
  );
  await runIsolatedCleanup(
    () =>
      query(
        `UPDATE dropboxes
         SET reminder_email = NULL,
             reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
         WHERE reminder_email IS NOT NULL
           AND (status NOT IN ('active', 'paused') OR submission_count > 0 OR expires_at <= NOW())`,
      ),
    undefined,
  );

  // Safety-net enqueue for overdue active reminders missing an active queue item.
  await runIsolatedCleanup(
    () =>
      query(
        `INSERT INTO background_jobs (job_type, payload_json, run_at)
         SELECT
           'reminder.send',
           jsonb_build_object('target_kind', 'transfer', 'target_id', t.id::text),
           NOW()
         FROM transfers t
         WHERE t.reminder_email IS NOT NULL
           AND t.reminder_sent_at IS NULL
           AND t.reminder_offset_hours IS NOT NULL
           AND t.status = 'active'
           AND t.download_count = 0
           AND t.expires_at > NOW()
           AND t.expires_at - make_interval(hours => t.reminder_offset_hours) <= NOW()
           AND NOT EXISTS (
             SELECT 1
             FROM background_jobs bj
             WHERE bj.job_type = 'reminder.send'
               AND bj.payload_json->>'target_kind' = 'transfer'
               AND bj.payload_json->>'target_id' = t.id::text
               AND bj.status IN ('pending', 'running', 'failed')
           )
         LIMIT 50`,
      ),
    undefined,
  );
  await runIsolatedCleanup(
    () =>
      query(
        `INSERT INTO background_jobs (job_type, payload_json, run_at)
         SELECT
           'reminder.send',
           jsonb_build_object('target_kind', 'dropbox', 'target_id', d.id::text),
           NOW()
         FROM dropboxes d
         WHERE d.reminder_email IS NOT NULL
           AND d.reminder_sent_at IS NULL
           AND d.reminder_offset_hours IS NOT NULL
           AND d.status = 'active'
           AND d.submission_count = 0
           AND d.expires_at > NOW()
           AND d.expires_at - make_interval(hours => d.reminder_offset_hours) <= NOW()
           AND NOT EXISTS (
             SELECT 1
             FROM background_jobs bj
             WHERE bj.job_type = 'reminder.send'
               AND bj.payload_json->>'target_kind' = 'dropbox'
               AND bj.payload_json->>'target_id' = d.id::text
               AND bj.status IN ('pending', 'running', 'failed')
           )
         LIMIT 50`,
      ),
    undefined,
  );

  // Safety net: re-enqueue overdue multi-checkpoint Auto-Chase dropbox schedules
  // that were skipped during nonCriticalEmailsPaused or transient enqueue errors.
  await runIsolatedCleanup(
    () =>
      query(
        `INSERT INTO background_jobs (job_type, payload_json, status, run_at)
         SELECT
           'reminder.send',
           jsonb_build_object('target_kind', 'dropbox', 'target_id', d.id::text, 'schedule_id', drs.id::text),
           'pending',
           NOW()
         FROM dropbox_reminder_schedules drs
         JOIN dropboxes d ON d.id = drs.dropbox_id
         WHERE drs.status = 'pending'
           AND drs.scheduled_for <= NOW()
           AND d.status = 'active'
           AND d.expires_at > NOW()
           AND d.reminder_email IS NOT NULL
           AND NOT EXISTS (
             SELECT 1
             FROM background_jobs bj
             WHERE bj.job_type = 'reminder.send'
               AND bj.payload_json->>'target_kind' = 'dropbox'
               AND bj.payload_json->>'target_id' = d.id::text
               AND bj.payload_json->>'schedule_id' = drs.id::text
               AND bj.status IN ('pending', 'running', 'failed')
           )
         LIMIT 50`,
      ),
    undefined,
  );

  return {
    ok: true,
    purged_count: purgedCount,
    pending_orphans_purged: pendingOrphansPurged,
    expired_purged: expiredPurged,
    burned_purged: burnedPurged,
    failed_count: failedCount,
    otps_purged: otpsPurged,
    rate_limits_purged: rateLimitsPurged,
    background_jobs_pruned: backgroundJobsPruned,
    sessions_pruned: sessionsPruned,
    webauthn_challenges_pruned: webauthnChallengesPruned,
    recovery_challenges_pruned: recoveryChallengesPruned,
    sandbox_sessions_pruned: sandboxSessionsPruned,
    webhook_deliveries_pruned: webhookDeliveriesPruned,
    billing_events_pruned: billingEventsPruned,
    signup_email_otps_pruned: signupEmailOtpsPruned,
    mfa_login_challenges_pruned: mfaLoginChallengesPruned,
  };
}

/**
 * Claims due outbound webhook deliveries via SKIP LOCKED and dispatches them
 * strictly outside open Postgres transactions.
 */
export async function runWebhookDispatchBatch(): Promise<WebhookDispatchSummary> {
  if ((await getSystemSettings()).nonCriticalEmailsPaused) {
    return {
      ok: true,
      claimed: 0,
      delivered: 0,
      failed: 0,
      dead_letter: 0,
    };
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
         SET next_attempt_at = NOW() + INTERVAL '3 minutes',
             attempt_count = attempt_count + 1
         WHERE id = ANY($1::uuid[])`,
        [ids],
      );
    }

    return dueRes.rows;
  });

  const outcomes = await runWithHostConcurrency<
    ClaimedDeliveryRow,
    "delivered" | "dead_letter" | "failed"
  >(
    claimed,
    WEBHOOK_DISPATCH_CONCURRENCY,
    WEBHOOK_MAX_CONCURRENCY_PER_HOST,
    (job) => extractWebhookHost(job.url),
    async (job) => {
    const nextAttemptNumber = job.attempt_count + 1;
    let statusCode: number | null = null;
    let failureReason: string | null = null;
    let succeeded = false;

    try {
      const ssrf = await assertSafeWebhookTarget(job.url);
      if (!ssrf.ok || !ssrf.normalizedUrl || !ssrf.resolvedAddresses) {
        throw new Error(ssrf.error ?? "Webhook target blocked by SSRF check.");
      }

      const secret = await decryptWebhookSecret(
        job.webhook_id,
        new Uint8Array(job.secret_ciphertext),
      );
      const rawBody = JSON.stringify(job.payload_json);
      const signed = await signWebhookPayload(secret, rawBody);

      const response = await sendPinnedHttpRequest({
        url: ssrf.normalizedUrl,
        resolvedAddresses: ssrf.resolvedAddresses,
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
        timeoutMs: OUTBOUND_TIMEOUT_MS,
        maxResponseBytes: MAX_ERROR_BODY_BYTES,
      });

      statusCode = response.status;
      if (response.status >= 200 && response.status < 300) {
        succeeded = true;
      } else if (response.status >= 300 && response.status < 400) {
        failureReason = `HTTP ${response.status} redirect rejected by webhook SSRF policy.`;
      } else {
        const snippet = response.bodyBuffer
          .toString("utf8")
          .replace(/[\r\n\t]+/g, " ")
          .trim()
          .slice(0, 300);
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

    try {
      if (succeeded) {
        await query(
          `UPDATE webhook_deliveries
           SET status = 'delivered',
               last_status_code = $3,
               last_error = NULL,
               delivered_at = NOW()
           WHERE id = $1
             AND status IN ('pending', 'failed')
             AND attempt_count = $2`,
          [job.delivery_id, nextAttemptNumber, statusCode],
        );
        return "delivered";
      }

      if (nextAttemptNumber >= MAX_WEBHOOK_ATTEMPTS) {
        await query(
          `UPDATE webhook_deliveries
           SET status = 'dead_letter',
               last_status_code = $3,
               last_error = $4
           WHERE id = $1
             AND status IN ('pending', 'failed')
             AND attempt_count = $2`,
          [job.delivery_id, nextAttemptNumber, statusCode, failureReason],
        );
        return "dead_letter";
      }

      const delaySec = computeWebhookRetryDelaySeconds(nextAttemptNumber);
      await query(
        `UPDATE webhook_deliveries
         SET status = 'failed',
             last_status_code = $3,
             last_error = $4,
             next_attempt_at = NOW() + make_interval(secs => $5)
         WHERE id = $1
           AND status IN ('pending', 'failed')
           AND attempt_count = $2`,
        [
          job.delivery_id,
          nextAttemptNumber,
          statusCode,
          failureReason,
          delaySec,
        ],
      );
      return "failed";
    } catch {
      // Isolate per-delivery DB update failures so sibling deliveries finish cleanly.
      return "failed";
    }
  });

  let deliveredCount = 0;
  let failedCount = 0;
  let deadLetterCount = 0;
  for (const outcome of outcomes) {
    if (outcome === "delivered") {
      deliveredCount += 1;
    } else if (outcome === "dead_letter") {
      deadLetterCount += 1;
    } else {
      failedCount += 1;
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

const reminderSendPayloadSchema = z.object({
  target_kind: z.enum(["transfer", "dropbox"]),
  target_id: z.string().uuid(),
  schedule_id: z.string().uuid().optional(),
});

async function resolveReminderBaseOrigin(
  organizationId: string | null,
): Promise<string> {
  const defaultOrigin =
    process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ||
    "http://localhost:3000";
  if (!organizationId) {
    return defaultOrigin;
  }

  const domainRes = await query<{ hostname: string }>(
    `SELECT hostname
     FROM org_custom_domains
     WHERE organization_id = $1
       AND status = 'verified'
     ORDER BY created_at DESC
     LIMIT 1`,
    [organizationId],
  );
  const customHost = domainRes.rows[0]?.hostname;
  if (!customHost) {
    return defaultOrigin;
  }
  return `https://${customHost}`;
}

/**
 * Executes a zero-knowledge expiry reminder job.
 * Preserves `reminder_email` across SMTP failures so retries work,
 * and scrubs `reminder_email = NULL` only once sent or verified ineligible.
 */
export async function runReminderSendJob(payload: unknown): Promise<void> {
  if ((await getSystemSettings()).nonCriticalEmailsPaused) {
    return;
  }
  const parsed = reminderSendPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("Invalid reminder.send job payload.");
  }

  const {
    target_kind: targetKind,
    target_id: targetId,
    schedule_id: scheduleId,
  } = parsed.data;

  if (targetKind === "transfer") {
    const res = await query<{
      id: string;
      sender_id: string | null;
      status: string;
      download_count: number;
      expires_at: Date;
      reminder_email: string | null;
      reminder_sent_at: Date | null;
      org_id: string | null;
      org_name: string | null;
      brand_accent_hex: string | null;
    }>(
      `SELECT
         t.id,
         t.sender_id,
         t.status,
         t.download_count,
         t.expires_at,
         t.reminder_email,
         t.reminder_sent_at,
         COALESCE(m.organization_id, t.storage_org_id) AS org_id,
         o.name AS org_name,
         o.brand_accent_hex
       FROM transfers t
       LEFT JOIN matters m ON m.id = t.matter_id
       LEFT JOIN organizations o
         ON o.id = COALESCE(m.organization_id, t.storage_org_id)
       WHERE t.id = $1
       LIMIT 1`,
      [targetId],
    );
    const row = res.rows[0];
    if (!row) {
      return;
    }

    const eligible = isTransferReminderEligible({
      status: row.status,
      downloadCount: row.download_count,
      expiresAt: row.expires_at,
      reminderEmail: row.reminder_email,
      reminderSentAt: row.reminder_sent_at,
    });
    if (!eligible || !row.reminder_email) {
      await scrubReminderEmailOnTarget("transfer", row.id);
      return;
    }

    const origin = await resolveReminderBaseOrigin(row.org_id);
    const targetUrl = `${origin}/d/${row.id}`;
    const emailMsg = renderExpiryReminderEmail({
      to: row.reminder_email,
      targetKind: "transfer",
      targetUrl,
      expiresAtIso: row.expires_at.toISOString(),
      orgName: row.org_name,
      brandAccentHex: row.brand_accent_hex,
    });

    try {
      await sendEmail(emailMsg);
    } catch {
      throw new Error("SMTP reminder email delivery failed.");
    }

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE transfers
         SET reminder_email = NULL,
             reminder_sent_at = NOW(),
             reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
         WHERE id = $1
           AND reminder_email IS NOT NULL`,
        [row.id],
      );

      if (row.org_id) {
        await insertGovernanceAuditEvent(client, {
          scopeType: "org",
          scopeId: row.org_id,
          actorUserId: null,
          eventType: "reminder.sent",
          targetId: row.id,
          metadata: { target_kind: "transfer" },
          ipHash: "system",
        });
      } else if (row.sender_id) {
        await insertGovernanceAuditEvent(client, {
          scopeType: "user",
          scopeId: row.sender_id,
          actorUserId: null,
          eventType: "reminder.sent",
          targetId: row.id,
          metadata: { target_kind: "transfer" },
          ipHash: "system",
        });
      }

      await enqueueWebhookEvent(client, {
        userId: row.sender_id,
        organizationId: row.org_id,
        eventType: "reminder.sent",
        data: {
          target_kind: "transfer",
          target_id: row.id,
          organization_id: row.org_id,
          expires_at: row.expires_at.toISOString(),
        },
      });
    });
    if (row.sender_id) {
      dispatchExpirySummaryNotification({
        origin,
        userId: row.sender_id,
        targetKind: "transfer",
        targetId: row.id,
      });
    }
    return;
  }

  if (scheduleId) {
    const schedState = await withTransaction(async (client) => {
      const schedRes = await client.query<{
        schedule_id: string;
        offset_hours: number;
        schedule_status: string;
        dropbox_id: string;
        owner_id: string;
        organization_id: string | null;
        dropbox_status: string;
        submission_count: number;
        expires_at: Date;
        reminder_email: string | null;
        chase_paused_at: Date | null;
        chase_cancelled_at: Date | null;
        org_name: string | null;
        brand_accent_hex: string | null;
        total_slots: number;
        total_required: number;
        remaining_required: number;
        other_pending_count: number;
      }>(
        `SELECT
           drs.id AS schedule_id,
           drs.offset_hours,
           drs.status AS schedule_status,
           d.id AS dropbox_id,
           d.owner_id,
           d.organization_id,
           d.status AS dropbox_status,
           d.submission_count,
           d.expires_at,
           d.reminder_email,
           d.chase_paused_at,
           d.chase_cancelled_at,
           o.name AS org_name,
           o.brand_accent_hex,
           (SELECT COUNT(*)::int FROM dropbox_checklist_slots s WHERE s.dropbox_id = d.id) AS total_slots,
           (SELECT COUNT(*)::int FROM dropbox_checklist_slots s WHERE s.dropbox_id = d.id AND s.required = TRUE) AS total_required,
           (SELECT COUNT(*)::int FROM dropbox_checklist_slots s WHERE s.dropbox_id = d.id AND s.required = TRUE AND s.status IN ('pending', 'replacement_requested')) AS remaining_required,
           (SELECT COUNT(*)::int FROM dropbox_reminder_schedules s2 WHERE s2.dropbox_id = d.id AND s2.status = 'pending' AND s2.id <> drs.id) AS other_pending_count
         FROM dropbox_reminder_schedules drs
         JOIN dropboxes d ON d.id = drs.dropbox_id
         LEFT JOIN organizations o ON o.id = d.organization_id
         WHERE drs.id = $1
           AND drs.dropbox_id = $2
         FOR UPDATE OF drs`,
        [scheduleId, targetId],
      );

      const row = schedRes.rows[0];
      if (!row || row.schedule_status !== "pending") {
        return null;
      }

      const decision = evaluateChecklistChaseState({
        dropboxStatus: row.dropbox_status,
        expiresAt: row.expires_at,
        reminderEmail: row.reminder_email,
        chasePausedAt: row.chase_paused_at,
        chaseCancelledAt: row.chase_cancelled_at,
        hasChecklist: row.total_slots > 0,
        remainingRequiredSlots: row.remaining_required,
        submissionCount: row.submission_count,
      });

      if (decision === "suppress_fulfilled") {
        await client.query(
          `UPDATE dropbox_reminder_schedules
           SET status = 'suppressed'
           WHERE dropbox_id = $1
             AND status = 'pending'`,
          [row.dropbox_id],
        );
        await client.query(
          `UPDATE dropboxes
           SET reminder_email = NULL,
               reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
           WHERE id = $1
             AND reminder_email IS NOT NULL`,
          [row.dropbox_id],
        );
        return { decision, row } as const;
      }

      if (decision === "cancel_inactive") {
        await client.query(
          `UPDATE dropbox_reminder_schedules
           SET status = 'cancelled',
               cancelled_at = COALESCE(cancelled_at, NOW())
           WHERE dropbox_id = $1
             AND status = 'pending'`,
          [row.dropbox_id],
        );
        await client.query(
          `UPDATE dropboxes
           SET reminder_email = NULL,
               reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
           WHERE id = $1
             AND reminder_email IS NOT NULL`,
          [row.dropbox_id],
        );
        return { decision, row } as const;
      }

      if (decision === "skip_paused") {
        await client.query(
          `UPDATE dropbox_reminder_schedules
           SET status = 'suppressed'
           WHERE id = $1
             AND status = 'pending'`,
          [row.schedule_id],
        );
        if (row.other_pending_count === 0 && row.dropbox_status !== "paused") {
          await client.query(
            `UPDATE dropboxes
             SET reminder_email = NULL,
                 reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
             WHERE id = $1
               AND reminder_email IS NOT NULL`,
            [row.dropbox_id],
          );
        }
        return { decision, row } as const;
      }

      return { decision, row } as const;
    });

    if (!schedState || schedState.decision !== "send") {
      return;
    }

    const row = schedState.row;
    if (!row.reminder_email) {
      return;
    }

    const origin = await resolveReminderBaseOrigin(row.organization_id);
    const targetUrl = `${origin}/u/${row.dropbox_id}`;
    const emailMsg = renderExpiryReminderEmail({
      to: row.reminder_email,
      targetKind: "dropbox",
      targetUrl,
      expiresAtIso: row.expires_at.toISOString(),
      orgName: row.org_name,
      brandAccentHex: row.brand_accent_hex,
      checklistProgress:
        row.total_required > 0
          ? {
              remainingRequired: row.remaining_required,
              totalRequired: row.total_required,
              checkpointHours: row.offset_hours,
              hasMoreReminders: row.other_pending_count > 0,
            }
          : null,
    });

    try {
      await sendEmail(emailMsg);
    } catch {
      throw new Error("SMTP reminder email delivery failed.");
    }

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE dropbox_reminder_schedules
         SET status = 'sent',
             sent_at = NOW()
         WHERE id = $1
           AND status = 'pending'`,
        [row.schedule_id],
      );

      const remainingRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM dropbox_reminder_schedules
         WHERE dropbox_id = $1
           AND status = 'pending'`,
        [row.dropbox_id],
      );
      const remainingPending = remainingRes.rows[0]?.cnt ?? 0;

      if (remainingPending === 0) {
        await client.query(
          `UPDATE dropboxes
           SET reminder_email = NULL,
               reminder_sent_at = NOW(),
               reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
           WHERE id = $1`,
          [row.dropbox_id],
        );
      } else {
        await client.query(
          `UPDATE dropboxes
           SET reminder_sent_at = NOW()
           WHERE id = $1`,
          [row.dropbox_id],
        );
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: row.organization_id ? "org" : "user",
        scopeId: row.organization_id ?? row.owner_id,
        actorUserId: null,
        eventType: "reminder.sent",
        targetId: row.dropbox_id,
        metadata: {
          target_kind: "dropbox",
          offset_hours: row.offset_hours,
          remaining_required: row.remaining_required,
        },
        ipHash: "system",
      });

      await enqueueWebhookEvent(client, {
        userId: row.organization_id ? null : row.owner_id,
        organizationId: row.organization_id,
        eventType: "reminder.sent",
        data: {
          target_kind: "dropbox",
          target_id: row.dropbox_id,
          organization_id: row.organization_id,
          offset_hours: row.offset_hours,
          expires_at: row.expires_at.toISOString(),
        },
      });
    });
    dispatchExpirySummaryNotification({
      origin,
      userId: row.owner_id,
      targetKind: "dropbox",
      targetId: row.dropbox_id,
      remainingRequired: row.remaining_required,
      totalRequired: row.total_required,
    });
    return;
  }

  const res = await query<{
    id: string;
    owner_id: string;
    organization_id: string | null;
    status: string;
    submission_count: number;
    expires_at: Date;
    reminder_email: string | null;
    reminder_sent_at: Date | null;
    org_name: string | null;
    brand_accent_hex: string | null;
  }>(
    `SELECT
       d.id,
       d.owner_id,
       d.organization_id,
       d.status,
       d.submission_count,
       d.expires_at,
       d.reminder_email,
       d.reminder_sent_at,
       o.name AS org_name,
       o.brand_accent_hex
     FROM dropboxes d
     LEFT JOIN organizations o ON o.id = d.organization_id
     WHERE d.id = $1
     LIMIT 1`,
    [targetId],
  );
  const row = res.rows[0];
  if (!row) {
    return;
  }

  const eligible = isDropboxReminderEligible({
    status: row.status,
    submissionCount: row.submission_count,
    expiresAt: row.expires_at,
    reminderEmail: row.reminder_email,
    reminderSentAt: row.reminder_sent_at,
  });
  if (!eligible || !row.reminder_email) {
    await scrubReminderEmailOnTarget("dropbox", row.id);
    return;
  }

  const origin = await resolveReminderBaseOrigin(row.organization_id);
  const targetUrl = `${origin}/u/${row.id}`;
  const emailMsg = renderExpiryReminderEmail({
    to: row.reminder_email,
    targetKind: "dropbox",
    targetUrl,
    expiresAtIso: row.expires_at.toISOString(),
    orgName: row.org_name,
    brandAccentHex: row.brand_accent_hex,
  });

  try {
    await sendEmail(emailMsg);
  } catch {
    throw new Error("SMTP reminder email delivery failed.");
  }

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE dropboxes
       SET reminder_email = NULL,
           reminder_sent_at = NOW(),
           reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
       WHERE id = $1
         AND reminder_email IS NOT NULL`,
      [row.id],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: row.organization_id ? "org" : "user",
      scopeId: row.organization_id ?? row.owner_id,
      actorUserId: null,
      eventType: "reminder.sent",
      targetId: row.id,
      metadata: { target_kind: "dropbox" },
      ipHash: "system",
    });

    await enqueueWebhookEvent(client, {
      userId: row.organization_id ? null : row.owner_id,
      organizationId: row.organization_id,
      eventType: "reminder.sent",
      data: {
        target_kind: "dropbox",
        target_id: row.id,
        organization_id: row.organization_id,
        expires_at: row.expires_at.toISOString(),
      },
    });
  });
  dispatchExpirySummaryNotification({
    origin,
    userId: row.owner_id,
    targetKind: "dropbox",
    targetId: row.id,
  });
}

export async function dispatchBackgroundJobHandler(
  jobType: string,
  payload: unknown,
): Promise<void> {
  switch (jobType) {
    case "reaper.sweep": {
      const summary = await runReaperSweep();
      if (summary.failed_count > 0) {
        throw new Error(
          `Reaper sweep completed with ${summary.failed_count} cleanup failure(s).`,
        );
      }
      return;
    }
    case "webhooks.dispatch":
      await runWebhookDispatchBatch();
      return;
    case "sentinel.sweep":
      await runSentinelSweep();
      return;
    case "email.send":
      await runEmailSendJob(payload);
      return;
    case "reminder.send":
      await runReminderSendJob(payload);
      return;
    default:
      throw new Error(`Unsupported background job type: ${jobType}`);
  }
}
