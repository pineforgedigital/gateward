import { randomUUID } from "node:crypto";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
  resolveScopedTargetOrgId,
} from "@/lib/auth/context";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { enforceWorkspaceWritesOpen } from "@/lib/operator/auth";
import { hashAuthVerifier } from "@/lib/auth/password";
import { decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import {
  checkTransferInitEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import {
  evaluateTransferAgainstPolicy,
  loadEffectiveTransferPolicyForUser,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { validateMatterAttachment } from "@/lib/matters/server";
import { validateReminderConfig } from "@/lib/reminders";
import { hashClientIp, hashRecipientEmail } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { classifyAccountMaturityBand } from "@/lib/sentinel/baselines";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { checkGlobalManagedStorageQuota } from "@/lib/storage/global-quota";
import {
  createPresignedPutUrls,
  getEnabledByosOrgId,
} from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  initTransferSchema,
  normalizeDownloadBudget,
  validateAvailableAtWindow,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

class GlobalQuotaExceededError extends Error {
  constructor(readonly response: Response) {
    super("GLOBAL_STORAGE_CAP_REACHED");
  }
}

class BatchInitError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

interface InitRow {
  id: string;
  expires_at: Date;
  available_at: Date | null;
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const writesPaused = await enforceWorkspaceWritesOpen(request);
  if (writesPaused) {
    return writesPaused;
  }
  const session = authResult.auth;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const candidateBatchId =
    typeof rawBody === "object" &&
    rawBody !== null &&
    !Array.isArray(rawBody) &&
    "batch_id" in rawBody &&
    typeof (rawBody as { batch_id?: unknown }).batch_id === "string"
      ? (rawBody as { batch_id: string }).batch_id
      : null;

  const limited = await enforceUserRateLimit(
    session.user.id,
    candidateBatchId && /^[0-9a-f-]{36}$/i.test(candidateBatchId)
      ? RATE_LIMITS.batchTransferInit
      : RATE_LIMITS.transferInit,
  );
  if (limited) return limited;

  const clientIpHash = hashClientIp(request);
  const actorCtx = {
    userId: session.user.id,
    email: session.user.email,
    emailVerifiedAt: session.user.emailVerifiedAt,
  };
  const containmentHit = await checkActiveSentinelContainment({
    targetType: "user",
    targetId: session.user.id,
    actions: ["link_creation_pause", "upload_cooldown"],
    actor: actorCtx,
  });
  if (containmentHit) {
    return sentinelContainmentResponse(containmentHit);
  }

  const parsed = initTransferSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: "Invalid transfer initialization parameters.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const {
    chunk_count,
    total_size_bytes,
    ttl_seconds,
    burn_after_view,
    max_downloads,
    available_at,
    pin_salt,
    pin_auth_verifier,
    delivery_mode,
    server_key_share,
    recipient_email,
    organization_id,
    matter_id = null,
    batch_id = null,
    require_attestation = false,
    required_attestation_count = 1,
    watermark_preview = false,
    require_fence_view = false,
    reminder_email = null,
    reminder_offset_hours = null,
  } = parsed.data;

  const { burnAfterView: effectiveBurnAfterView, maxDownloads: effectiveMaxDownloads } =
    normalizeDownloadBudget(burn_after_view, max_downloads);

  const reminderConfig = validateReminderConfig({
    reminderEmail: reminder_email,
    reminderOffsetHours: reminder_offset_hours,
    ttlSeconds: ttl_seconds,
  });
  if (!reminderConfig.ok) {
    return jsonNoStore(
      {
        error: reminderConfig.error,
        code: "INVALID_REMINDER_CONFIG",
      },
      400,
    );
  }

  const availableCheck = validateAvailableAtWindow(available_at, ttl_seconds);
  if (!availableCheck.ok) {
    return jsonNoStore(
      {
        error: availableCheck.error,
        code: "INVALID_AVAILABLE_AT",
      },
      400,
    );
  }
  const effectiveAvailableAt = availableCheck.availableAt;

  const targetOrgId = resolveScopedTargetOrgId(session, organization_id);
  const scopeDenied = assertApiKeyOrgAccess(session, targetOrgId);
  if (scopeDenied) return scopeDenied;

  if (targetOrgId) {
    const memberCheck = await query<{ id: string }>(
      `SELECT id
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
         AND status = 'active'
       LIMIT 1`,
      [targetOrgId, session.user.id],
    );
    if (memberCheck.rows.length === 0) {
      return jsonNoStore(
        { error: "Active organization membership is required for org transfers." },
        403,
      );
    }

    const mfaDenied = await assertOrgMemberMfa(session.user.id, targetOrgId);
    if (mfaDenied) return mfaDenied;
  }

  let resolvedMatterId: string | null = null;
  if (matter_id) {
    const matterCheck = await validateMatterAttachment({
      matterId: matter_id,
      userId: session.user.id,
      targetOrgId,
    });
    if (!matterCheck.ok) {
      return jsonNoStore({ error: matterCheck.error }, matterCheck.status);
    }
    resolvedMatterId = matterCheck.matter.id;
  }

  const effectivePolicy = await loadEffectiveTransferPolicyForUser(
    session.user.id,
    targetOrgId,
  );
  const policyCheck = evaluateTransferAgainstPolicy(effectivePolicy, {
    hasPin: Boolean(pin_salt && pin_auth_verifier),
    deliveryMode: delivery_mode,
    burnAfterView: effectiveBurnAfterView,
    maxDownloads: effectiveMaxDownloads,
    ttlSeconds: ttl_seconds,
    recipientEmail: recipient_email ?? null,
    watermarkPreview: watermark_preview,
  });
  if (!policyCheck.ok) {
    return policyViolationResponse(policyCheck.violation);
  }

  const transferId = randomUUID();
  const pinSaltBuffer = pin_salt
    ? Buffer.from(decodeBase64Url(pin_salt))
    : null;
  const pinVerifierHash = pin_auth_verifier
    ? await hashAuthVerifier(pin_auth_verifier)
    : null;

  const serverKeyShareBuffer =
    delivery_mode === "split_key_email" && server_key_share
      ? Buffer.from(decodeBase64Url(server_key_share))
      : null;
  const recipientEmailHash =
    delivery_mode === "split_key_email" && recipient_email
      ? hashRecipientEmail(recipient_email, transferId)
      : null;

  const storageOrgId = await getEnabledByosOrgId(targetOrgId);

  let created: InitRow | undefined;
  try {
    created = await withTransaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('gateward:user-quota:' || $1, 0))`,
        [session.user.id],
      );
      const activeRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM transfers
         WHERE sender_id = $1
           AND status IN ('pending', 'active')
           AND expires_at > NOW()`,
        [session.user.id],
      );
      const violation = checkTransferInitEntitlement(session.user.planTier, {
        totalSizeBytes: total_size_bytes,
        ttlSeconds: ttl_seconds,
        burnAfterView: effectiveBurnAfterView,
        currentActiveTransfers: activeRes.rows[0]?.count ?? 0,
      });
      if (violation) {
        void emitSentinelSignal({
          signalType: "quota.exceeded",
          severity: "low",
          routeKey: "POST /api/transfers/init",
          statusCode: 403,
          ruleKey: "quota.storage_burst",
          actor: actorCtx,
          orgId: targetOrgId,
          ipHash: clientIpHash,
          targetType: "user",
          targetId: session.user.id,
          planTier: session.user.planTier,
          maturityBand: classifyAccountMaturityBand(
            new Date(session.user.createdAt),
          ),
          metadata: { quota_code: violation.code },
        }).catch(() => undefined);
        throw new GlobalQuotaExceededError(planUpgradeRequiredResponse(violation));
      }

      const globalStorageCheck = await checkGlobalManagedStorageQuota({
        additionalBytes: total_size_bytes,
        storageOrgId,
        routeKey: "POST /api/transfers/init",
        client,
      });
      if (!globalStorageCheck.allowed) {
        throw new GlobalQuotaExceededError(globalStorageCheck.response);
      }

      let resolvedBatchId: string | null = null;
      if (batch_id) {
        const batchRes = await client.query<{
          id: string;
          creator_user_id: string;
          organization_id: string | null;
          matter_id: string | null;
          mode: string;
          status: string;
          recipient_count: number;
          dispatched_count: number;
        }>(
          `SELECT
             id,
             creator_user_id,
             organization_id,
             matter_id,
             mode,
             status,
             recipient_count,
             dispatched_count
           FROM dispatch_batches
           WHERE id = $1
           FOR UPDATE`,
          [batch_id],
        );
        const batch = batchRes.rows[0];
        if (!batch || batch.creator_user_id !== session.user.id) {
          throw new BatchInitError(404, "Dispatch batch not found.");
        }
        if (batch.mode !== "transfer") {
          throw new BatchInitError(
            400,
            "Dispatch batch mode does not accept encrypted transfers.",
          );
        }
        if (batch.status !== "active") {
          throw new BatchInitError(
            409,
            "Dispatch batch has been revoked.",
            "BATCH_REVOKED",
          );
        }
        if ((batch.organization_id ?? null) !== (targetOrgId ?? null)) {
          throw new BatchInitError(
            400,
            "Transfer organization scope does not match dispatch batch scope.",
          );
        }
        if ((batch.matter_id ?? null) !== (resolvedMatterId ?? null)) {
          throw new BatchInitError(
            400,
            "Transfer matter_id does not match dispatch batch matter.",
          );
        }
        if (batch.dispatched_count >= batch.recipient_count) {
          throw new BatchInitError(
            409,
            "Dispatch batch recipient capacity has been reached.",
            "BATCH_CAPACITY_REACHED",
          );
        }

        await client.query(
          `UPDATE dispatch_batches
           SET dispatched_count = dispatched_count + 1
           WHERE id = $1`,
          [batch.id],
        );
        resolvedBatchId = batch.id;
      }

      const result = await client.query<InitRow>(
        `INSERT INTO transfers (
           id,
           sender_id,
           direction,
           encrypted_metadata,
           chunk_count,
           total_size_bytes,
           burn_after_view,
           max_downloads,
           available_at,
           organization_id,
           storage_org_id,
           matter_id,
           batch_id,
           pin_salt,
           pin_verifier_hash,
           delivery_mode,
           server_key_share,
           recipient_email_hash,
           require_attestation,
           required_attestation_count,
           watermark_preview,
           require_fence_view,
           reminder_email,
           reminder_offset_hours,
           status,
           expires_at
         )
         VALUES (
           $1,
           $2,
           'outbound_link',
           $3,
           $4,
           $5,
           $6,
           $7,
           $8,
           $9,
           $10,
           $11,
           $12,
           $13,
           $14,
           $15,
           $16,
           $17,
           $18,
           $19,
           $20,
           $21,
           $22,
           $23,
           'pending',
           NOW() + make_interval(secs => $24)
         )
         RETURNING id, expires_at, available_at`,
        [
          transferId,
          session.user.id,
          Buffer.alloc(0),
          chunk_count,
          total_size_bytes,
          effectiveBurnAfterView,
          effectiveMaxDownloads,
          effectiveAvailableAt,
          targetOrgId,
          storageOrgId,
          resolvedMatterId,
          resolvedBatchId,
          pinSaltBuffer,
          pinVerifierHash,
          delivery_mode,
          serverKeyShareBuffer,
          recipientEmailHash,
          require_attestation,
          require_attestation ? required_attestation_count : 1,
          watermark_preview,
          require_fence_view,
          reminderConfig.email,
          reminderConfig.offsetHours,
          ttl_seconds,
        ],
      );
      return result.rows[0];
    });
  } catch (err) {
    if (err instanceof GlobalQuotaExceededError) {
      return err.response;
    }
    if (err instanceof BatchInitError) {
      return jsonNoStore(
        { error: err.message, ...(err.code ? { code: err.code } : {}) },
        err.status,
      );
    }
    throw err;
  }

  if (!created) {
    return jsonNoStore({ error: "Failed to initialize transfer." }, 500);
  }

  const uploadUrls = await createPresignedPutUrls(
    created.id,
    chunk_count,
    total_size_bytes,
    storageOrgId,
  );

  void emitSentinelSignal({
    signalType: "transfer.created",
    severity: "info",
    routeKey: "POST /api/transfers/init",
    statusCode: 201,
    ruleKey: "transfer.velocity_spike",
    actor: actorCtx,
    orgId: targetOrgId,
    ipHash: clientIpHash,
    targetType: "user",
    targetId: session.user.id,
    byteCount: total_size_bytes,
    planTier: session.user.planTier,
    maturityBand: classifyAccountMaturityBand(
      new Date(session.user.createdAt),
    ),
    metadata: {
      chunk_count,
      delivery_mode,
      plan_tier: session.user.planTier,
    },
  }).catch(() => undefined);

  return jsonNoStore(
    {
      transfer_uuid: created.id,
      expires_at: created.expires_at.toISOString(),
      max_downloads: effectiveMaxDownloads,
      available_at: created.available_at
        ? created.available_at.toISOString()
        : null,
      upload_urls: uploadUrls,
    },
    201,
  );
}
