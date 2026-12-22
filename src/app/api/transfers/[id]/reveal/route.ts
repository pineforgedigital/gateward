import { verifyAuthVerifier, verifyOtpCode } from "@/lib/auth/password";
import { encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { isRequestFromVerifiedOperator } from "@/lib/operator/auth";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import {
  createPresignedGetUrls,
  deleteTransferPrefixObjects,
} from "@/lib/storage/s3";
import { computeBurnGraceSeconds } from "@/lib/storage/verify-chunks";
import { createAckToken } from "@/lib/transfers/ack-token";
import { createAttestToken } from "@/lib/transfers/attest-token";
import { createBurnToken } from "@/lib/transfers/burn-token";
import {
  dispatchTransferBurnedNotification,
  dispatchTransferViewedNotification,
} from "@/lib/email/notifications";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import {
  MAX_OTP_ATTEMPTS,
  MAX_PIN_ATTEMPTS,
  revealTransferSchema,
  transferIdSchema,
} from "@/lib/transfers/validation";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

interface LockedTransferRow {
  id: string;
  sender_id: string | null;
  sender_public_key: Buffer | null;
  recipient_id: string | null;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  organization_id: string | null;
  storage_org_id: string | null;
  encrypted_metadata: Buffer;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  max_downloads: number | null;
  download_count: number;
  available_at: Date | null;
  expires_at: Date;
  status: string;
  pin_verifier_hash: string | null;
  failed_pin_attempts: number;
  delivery_mode: "magic_link" | "split_key_email";
  server_key_share: Buffer | null;
  ack_submitted: boolean;
  require_attestation: boolean;
  required_attestation_count: number;
  watermark_preview: boolean;
  require_fence_view: boolean;
  attestation_count: number;
  attestation_submitted: boolean;
}

interface LockedOtpRow {
  id: string;
  code_hash: string;
  attempts: number;
}

async function purgeExpiredTransfer(
  transferId: string,
  _chunkCount: number,
  ipHash: string,
  storageOrgId: string | null = null,
): Promise<void> {
  try {
    await deleteTransferPrefixObjects(transferId, storageOrgId);
    await withTransaction(async (client) => {
      const updated = await client.query<{ id: string }>(
        `UPDATE transfers
         SET storage_purged_at = NOW(),
             burn_grace_until = NULL,
             server_key_share = NULL,
             reminder_email = NULL,
             reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
         WHERE id = $1
           AND storage_purged_at IS NULL
         RETURNING id`,
        [transferId],
      );
      await client.query(`DELETE FROM transfer_chunks WHERE transfer_id = $1`, [
        transferId,
      ]);
      await client.query(`DELETE FROM transfer_otps WHERE transfer_id = $1`, [
        transferId,
      ]);
      if (updated.rowCount === 1) {
        await insertAuditEvent(client, {
          transferId,
          eventType: "expired_purged",
          ipHash,
        });
      }
    });
  } catch {
    // Reaper job acts as Layer 3 safety net if async storage purge fails.
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.reveal);
  if (limited) return limited;

  const ipHash = hashClientIp(request);
  const isVerifiedOperator = await isRequestFromVerifiedOperator(request);
  const opActor = isVerifiedOperator ? { isVerifiedOperator: true } : undefined;
  const guestThrottleHit = await checkActiveSentinelContainment({
    targetType: "ip_hash",
    targetId: ipHash,
    actions: ["guest_access_throttle"],
    actor: opActor,
  });
  if (guestThrottleHit) {
    return sentinelContainmentResponse(guestThrottleHit);
  }

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return unavailableResponse();
  }

  const resourceThrottleHit = await checkActiveSentinelContainment({
    targetType: "resource",
    targetId: id,
    actions: ["upload_cooldown", "guest_access_throttle"],
    actor: opActor,
  });
  if (resourceThrottleHit) {
    return sentinelContainmentResponse(resourceThrottleHit);
  }

  let rawBody: unknown = {};
  const bodyText = await request.text();
  if (bodyText.trim().length > 0) {
    try {
      rawBody = JSON.parse(bodyText);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
  }

  const parsedBody = revealTransferSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return jsonNoStore({ error: "Invalid reveal request payload." }, 400);
  }

  const pinAuthVerifier = parsedBody.data.pin_auth_verifier;
  const otpCode = parsedBody.data.otp_code;

  // Pre-verify Argon2id PIN/OTP digests outside the row lock so heavy KDF bursts do not hold Postgres locks (L-8).
  const preCheckRes = await query<{
    status: string;
    expires_at: Date;
    delivery_mode: "magic_link" | "split_key_email";
    pin_verifier_hash: string | null;
  }>(
    `SELECT status, expires_at, delivery_mode, pin_verifier_hash
     FROM transfers
     WHERE id = $1
       AND direction = 'outbound_link'
     LIMIT 1`,
    [id],
  );
  const preRow = preCheckRes.rows[0];
  let preOtpSnapshot: { id: string; code_hash: string } | null = null;
  let preOtpValid: boolean | null = null;
  let prePinValid: boolean | null = null;

  if (preRow && preRow.status === "active" && preRow.expires_at.getTime() > Date.now()) {
    if (preRow.delivery_mode === "split_key_email" && otpCode) {
      const preOtpRes = await query<{ id: string; code_hash: string }>(
        `SELECT id, code_hash
         FROM transfer_otps
         WHERE transfer_id = $1
           AND consumed_at IS NULL
           AND expires_at > NOW()
         ORDER BY created_at DESC
         LIMIT 1`,
        [id],
      );
      preOtpSnapshot = preOtpRes.rows[0] ?? null;
      if (preOtpSnapshot) {
        preOtpValid = await verifyOtpCode(preOtpSnapshot.code_hash, otpCode);
      }
    }
    if (preRow.pin_verifier_hash !== null) {
      prePinValid =
        typeof pinAuthVerifier === "string" &&
        (await verifyAuthVerifier(preRow.pin_verifier_hash, pinAuthVerifier));
    }
  }

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  const outcome = await withTransaction(async (client) => {
    const lockedRes = await client.query<LockedTransferRow>(
      `SELECT
         t.id,
         t.sender_id,
         sender_u.public_key AS sender_public_key,
         t.recipient_id,
         t.direction,
         COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id) AS organization_id,
         t.storage_org_id,
         t.encrypted_metadata,
         t.chunk_count,
         t.total_size_bytes,
         t.burn_after_view,
         t.max_downloads,
         t.download_count,
         t.available_at,
         t.expires_at,
         t.status,
         t.pin_verifier_hash,
         t.failed_pin_attempts,
         t.delivery_mode,
         t.server_key_share,
         EXISTS (
           SELECT 1
           FROM transfer_acknowledgements ta
           WHERE ta.transfer_id = t.id
         ) AS ack_submitted,
         t.require_attestation,
         t.required_attestation_count,
         t.watermark_preview,
         t.require_fence_view,
         (
           SELECT COUNT(*)::int
           FROM transfer_attestations tat
           WHERE tat.transfer_id = t.id
         ) AS attestation_count,
         (
           SELECT COUNT(*)::int
           FROM transfer_attestations tat
           WHERE tat.transfer_id = t.id
         ) >= t.required_attestation_count AS attestation_submitted
       FROM transfers t
       LEFT JOIN users sender_u ON sender_u.id = t.sender_id
       LEFT JOIN dropboxes d ON d.id = t.dropbox_id
       LEFT JOIN matters m ON m.id = t.matter_id
       LEFT JOIN dispatch_batches b ON b.id = t.batch_id
       WHERE t.id = $1
         AND t.direction = 'outbound_link'
       FOR UPDATE OF t`,
      [id],
    );

    const row = lockedRes.rows[0];
    if (
      !row ||
      row.status !== "active" ||
      (customOrgId && row.organization_id !== customOrgId)
    ) {
      return { kind: "unavailable" as const, expiredChunkCount: null };
    }

    if (row.expires_at.getTime() <= Date.now()) {
      await client.query(
        `UPDATE transfers
         SET status = 'expired',
             server_key_share = NULL,
             reminder_email = NULL,
             reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
         WHERE id = $1`,
        [row.id],
      );
      await client.query(`DELETE FROM transfer_otps WHERE transfer_id = $1`, [
        row.id,
      ]);
      return {
        kind: "unavailable" as const,
        expiredChunkCount: row.chunk_count,
        storageOrgId: row.storage_org_id,
      };
    }

    if (row.max_downloads !== null && row.download_count >= row.max_downloads) {
      return { kind: "unavailable" as const, expiredChunkCount: null };
    }

    if (row.available_at && row.available_at.getTime() > Date.now()) {
      return {
        kind: "embargoed" as const,
        availableAt: row.available_at.toISOString(),
      };
    }

    let verifiedOtpId: string | null = null;
    if (row.delivery_mode === "split_key_email") {
      if (!row.server_key_share) {
        return { kind: "unavailable" as const, expiredChunkCount: null };
      }

      const otpRes = await client.query<LockedOtpRow>(
        `SELECT id, code_hash, attempts
         FROM transfer_otps
         WHERE transfer_id = $1
           AND consumed_at IS NULL
           AND expires_at > NOW()
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [row.id],
      );

      const activeOtp = otpRes.rows[0];
      if (!activeOtp) {
        return {
          kind: "invalid_otp" as const,
          errorCode: "OTP_REQUIRED" as const,
          attemptsRemaining: 0,
        };
      }

      if (!otpCode) {
        return {
          kind: "invalid_otp" as const,
          errorCode: "OTP_REQUIRED" as const,
          attemptsRemaining: Math.max(0, MAX_OTP_ATTEMPTS - activeOtp.attempts),
        };
      }

      const otpValid =
        preOtpSnapshot &&
        preOtpValid !== null &&
        activeOtp.id === preOtpSnapshot.id &&
        activeOtp.code_hash === preOtpSnapshot.code_hash
          ? preOtpValid
          : await verifyOtpCode(activeOtp.code_hash, otpCode);
      if (!otpValid) {
        const nextOtpAttempts = activeOtp.attempts + 1;
        // Invalidate this 10-minute OTP after 5 failed guesses without DoS-burning the transfer.
        await client.query(
          `UPDATE transfer_otps
           SET attempts = $2::int,
               consumed_at = CASE WHEN $2::int >= $3::int THEN NOW() ELSE consumed_at END
           WHERE id = $1`,
          [activeOtp.id, nextOtpAttempts, MAX_OTP_ATTEMPTS],
        );
        return {
          kind: "invalid_otp" as const,
          errorCode: "INVALID_OTP" as const,
          attemptsRemaining: Math.max(0, MAX_OTP_ATTEMPTS - nextOtpAttempts),
        };
      }

      verifiedOtpId = activeOtp.id;
    }

    if (row.pin_verifier_hash !== null) {
      const pinValid =
        prePinValid !== null &&
        preRow?.pin_verifier_hash === row.pin_verifier_hash
          ? prePinValid
          : typeof pinAuthVerifier === "string" &&
            (await verifyAuthVerifier(row.pin_verifier_hash, pinAuthVerifier));

      if (!pinValid) {
        const nextAttempts = row.failed_pin_attempts + 1;
        await insertAuditEvent(client, {
          transferId: row.id,
          eventType: "failed_pin",
          ipHash,
        });

        if (nextAttempts >= MAX_PIN_ATTEMPTS) {
          await client.query(
            `UPDATE transfers
             SET failed_pin_attempts = $2,
                 status = 'burned',
                 server_key_share = NULL,
                 reminder_email = NULL,
                 reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
             WHERE id = $1`,
            [row.id, nextAttempts],
          );
          await client.query(
            `DELETE FROM transfer_otps WHERE transfer_id = $1`,
            [row.id],
          );
          await enqueueWebhookEvent(client, {
            userId: row.sender_id ?? row.recipient_id,
            organizationId: row.organization_id,
            eventType: "transfer.pin_locked",
            data: {
              transfer_id: row.id,
              direction: row.direction,
              failed_pin_attempts: nextAttempts,
            },
          });
          await enqueueWebhookEvent(client, {
            userId: row.sender_id ?? row.recipient_id,
            organizationId: row.organization_id,
            eventType: "transfer.burned",
            data: {
              transfer_id: row.id,
              direction: row.direction,
              reason: "pin_locked",
            },
          });
          return {
            kind: "auto_burned" as const,
            chunkCount: row.chunk_count,
            storageOrgId: row.storage_org_id,
            senderId: row.sender_id,
          };
        }

        await client.query(
          `UPDATE transfers
           SET failed_pin_attempts = $2
           WHERE id = $1`,
          [row.id, nextAttempts],
        );
        return {
          kind: "invalid_pin" as const,
          attemptsRemaining: MAX_PIN_ATTEMPTS - nextAttempts,
        };
      }
    }

    if (verifiedOtpId) {
      await client.query(
        `UPDATE transfer_otps
         SET consumed_at = NOW()
         WHERE id = $1`,
        [verifiedOtpId],
      );
    }

    const newCount = row.download_count + 1;
    const isFinalDownload =
      row.burn_after_view ||
      (row.max_downloads !== null && newCount >= row.max_downloads);
    const downloadsRemaining =
      row.max_downloads !== null
        ? Math.max(0, row.max_downloads - newCount)
        : null;
    const burnGraceSeconds = isFinalDownload
      ? computeBurnGraceSeconds(row.chunk_count)
      : 0;

    await client.query(
      `UPDATE transfers
       SET download_count = $2::int,
           status = CASE WHEN $3::boolean THEN 'burned' ELSE status END,
           server_key_share = CASE WHEN $3::boolean THEN NULL ELSE server_key_share END,
           reminder_email = NULL,
           reminder_scrubbed_at = CASE WHEN reminder_email IS NOT NULL THEN COALESCE(reminder_scrubbed_at, NOW()) ELSE reminder_scrubbed_at END,
           burn_grace_until = CASE
             WHEN $3::boolean THEN NOW() + make_interval(secs => $4::int)
             ELSE burn_grace_until
           END
       WHERE id = $1`,
      [row.id, newCount, isFinalDownload, burnGraceSeconds],
    );

    await insertAuditEvent(client, {
      transferId: row.id,
      eventType: "revealed",
      ipHash,
    });

    await enqueueWebhookEvent(client, {
      userId: row.sender_id ?? row.recipient_id,
      organizationId: row.organization_id,
      eventType: "transfer.revealed",
      data: {
        transfer_id: row.id,
        direction: row.direction,
        burn_after_view: row.burn_after_view,
        max_downloads: row.max_downloads,
        downloads_remaining: downloadsRemaining,
      },
    });

    if (isFinalDownload) {
      await enqueueWebhookEvent(client, {
        userId: row.sender_id ?? row.recipient_id,
        organizationId: row.organization_id,
        eventType: "transfer.burned",
        data: {
          transfer_id: row.id,
          direction: row.direction,
          reason: row.burn_after_view
            ? "burn_after_view"
            : "max_downloads_reached",
        },
      });
    }

    const existingAttestations = row.require_attestation
      ? (
          await client.query<{
            attestation_step: number;
            signer_label: string | null;
            attested_at: Date;
            payload_sha256_hex: string;
            previous_attestation_hash: string | null;
            receipt_json: Record<string, unknown>;
          }>(
            `SELECT
               attestation_step,
               signer_label,
               attested_at,
               payload_sha256_hex,
               previous_attestation_hash,
               receipt_json
             FROM transfer_attestations
             WHERE transfer_id = $1
             ORDER BY attestation_step ASC`,
            [row.id],
          )
        ).rows
      : [];

    return {
      kind: "active" as const,
      row,
      downloadsRemaining,
      isFinalDownload,
      burnGraceSeconds,
      existingAttestations: existingAttestations.map((a) => a.receipt_json),
    };
  });

  if (outcome.kind === "embargoed") {
    return jsonNoStore(
      {
        error: "Transfer is not yet available.",
        code: "TRANSFER_NOT_YET_AVAILABLE",
        available_at: outcome.availableAt,
      },
      425,
    );
  }

  if (outcome.kind === "invalid_otp") {
    void emitSentinelSignal({
      signalType: "transfer.otp_failed",
      severity: "low",
      routeKey: "POST /api/transfers/[id]/reveal",
      statusCode: 401,
      ruleKey: "transfer.pin_otp_probe",
      actor: opActor,
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { attempt_kind: "otp", error_code: outcome.errorCode },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error: outcome.errorCode,
        attempts_remaining: outcome.attemptsRemaining,
      },
      401,
    );
  }

  if (outcome.kind === "invalid_pin") {
    void emitSentinelSignal({
      signalType: "transfer.pin_failed",
      severity: "low",
      routeKey: "POST /api/transfers/[id]/reveal",
      statusCode: 401,
      ruleKey: "transfer.pin_otp_probe",
      actor: opActor,
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { attempt_kind: "pin" },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error: "INVALID_PIN",
        attempts_remaining: outcome.attemptsRemaining,
      },
      401,
    );
  }

  if (outcome.kind === "auto_burned") {
    void emitSentinelSignal({
      signalType: "transfer.pin_failed",
      severity: "medium",
      routeKey: "POST /api/transfers/[id]/reveal",
      statusCode: 410,
      ruleKey: "transfer.pin_otp_probe",
      actor: opActor,
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { attempt_kind: "pin_lockout" },
    }).catch(() => undefined);
    try {
      await deleteTransferPrefixObjects(id, outcome.storageOrgId);
      await withTransaction(async (client) => {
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
        await client.query(
          `DELETE FROM transfer_chunks WHERE transfer_id = $1`,
          [id],
        );
        await client.query(
          `DELETE FROM transfer_otps WHERE transfer_id = $1`,
          [id],
        );
        if (purged.rowCount === 1) {
          await insertAuditEvent(client, {
            transferId: id,
            eventType: "burned_auto",
            ipHash,
          });
        }
      });
    } catch {
      // Reaper job cleans up storage if immediate delete fails.
    }
    if (outcome.senderId) {
      dispatchTransferBurnedNotification({
        request,
        senderId: outcome.senderId,
        transferId: id,
        reason: "pin_lockout",
      });
    }
    return unavailableResponse();
  }

  if (outcome.kind === "unavailable") {
    if (outcome.expiredChunkCount !== null) {
      void purgeExpiredTransfer(
        id,
        outcome.expiredChunkCount,
        ipHash,
        outcome.storageOrgId ?? null,
      );
    }
    return unavailableResponse();
  }

  const downloadUrls = await createPresignedGetUrls(
    outcome.row.id,
    outcome.row.chunk_count,
    outcome.row.storage_org_id,
  );

  if (outcome.row.sender_id) {
    dispatchTransferViewedNotification({
      request,
      senderId: outcome.row.sender_id,
      transferId: outcome.row.id,
      burnAfterView: outcome.row.burn_after_view,
    });
  }

  return jsonNoStore({
    transfer_uuid: outcome.row.id,
    delivery_mode: outcome.row.delivery_mode,
    encrypted_metadata: encodeBase64Url(
      new Uint8Array(outcome.row.encrypted_metadata),
    ),
    ...(outcome.row.server_key_share
      ? {
        server_key_share: encodeBase64Url(
          new Uint8Array(outcome.row.server_key_share),
        ),
      }
      : {}),
    chunk_count: outcome.row.chunk_count,
    total_size_bytes: Number(outcome.row.total_size_bytes),
    burn_after_view: outcome.row.burn_after_view,
    max_downloads: outcome.row.max_downloads,
    downloads_remaining: outcome.downloadsRemaining,
    is_final_download: outcome.isFinalDownload,
    ...(outcome.isFinalDownload
      ? {
          burn_token: createBurnToken(outcome.row.id, {
            ttlSeconds: Math.max(900, outcome.burnGraceSeconds + 300),
          }),
        }
      : {}),
    expires_at: outcome.row.expires_at.toISOString(),
    ...(outcome.row.sender_id && outcome.row.sender_public_key
      ? {
        sender_public_key: encodeBase64Url(
          new Uint8Array(outcome.row.sender_public_key),
        ),
        ack_token: createAckToken(outcome.row.id),
        ack_submitted: outcome.row.ack_submitted,
      }
      : {}),
    require_attestation: outcome.row.require_attestation,
    required_attestation_count: outcome.row.required_attestation_count,
    attestation_count: outcome.existingAttestations.length,
    watermark_preview: outcome.row.watermark_preview,
    require_fence_view: outcome.row.require_fence_view,
    attestation_submitted: outcome.row.attestation_submitted,
    attestations: outcome.existingAttestations,
    ...(outcome.row.require_attestation && !outcome.row.attestation_submitted
      ? { attest_token: createAttestToken(outcome.row.id) }
      : {}),
    download_urls: downloadUrls,
  });
}
