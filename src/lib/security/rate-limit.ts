import { NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { isRequestFromVerifiedOperator } from "@/lib/operator/auth";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  resolveTightenedRateLimit,
} from "@/lib/sentinel/runtime";

export interface RateLimitPolicy {
  readonly prefix: string;
  readonly maxRequests: number;
  readonly windowSeconds: number;
}

export const RATE_LIMITS = {
  reveal: { prefix: "reveal", maxRequests: 10, windowSeconds: 60 },
  transferInit: { prefix: "transfer_init", maxRequests: 30, windowSeconds: 3600 },
  transferResume: { prefix: "transfer_resume", maxRequests: 60, windowSeconds: 3600 },
  dropboxInit: { prefix: "dropbox_init", maxRequests: 10, windowSeconds: 3600 },
  auth: { prefix: "auth", maxRequests: 10, windowSeconds: 900 },
  authLoginEmail: { prefix: "auth_login_email", maxRequests: 10, windowSeconds: 900 },
  mfaChallengeVerifyIp: { prefix: "mfa_verify_ip", maxRequests: 15, windowSeconds: 900 },
  mfaManage: { prefix: "mfa_manage", maxRequests: 15, windowSeconds: 900 },
  signupOtpRequestIp: { prefix: "signup_otp_ip", maxRequests: 10, windowSeconds: 900 },
  signupOtpRequestEmail: { prefix: "signup_otp_email", maxRequests: 5, windowSeconds: 900 },
  signupOtpVerifyIp: { prefix: "signup_otp_verify_ip", maxRequests: 20, windowSeconds: 900 },
  sendEmail: { prefix: "send_email", maxRequests: 10, windowSeconds: 3600 },
  otpRequestIp: { prefix: "otp_req_ip", maxRequests: 5, windowSeconds: 300 },
  otpRequestTransfer: { prefix: "otp_req_tx", maxRequests: 5, windowSeconds: 900 },
  labelUpdate: { prefix: "label_update", maxRequests: 60, windowSeconds: 300 },
  orgMemberInvite: { prefix: "org_member_invite", maxRequests: 20, windowSeconds: 3600 },
  passkeyPrfEnroll: { prefix: "passkey_prf_enroll", maxRequests: 20, windowSeconds: 3600 },
  apiKeyRequest: { prefix: "api_key_req", maxRequests: 120, windowSeconds: 60 },
  developerManage: { prefix: "dev_manage", maxRequests: 30, windowSeconds: 300 },
  transferInfo: { prefix: "transfer_info", maxRequests: 60, windowSeconds: 60 },
  transferAck: { prefix: "transfer_ack", maxRequests: 10, windowSeconds: 300 },
  transferConfirmBurn: { prefix: "confirm_burn", maxRequests: 30, windowSeconds: 300 },
  powChallengeIp: { prefix: "pow_challenge", maxRequests: 120, windowSeconds: 60 },
  dropboxPublic: { prefix: "dropbox_public", maxRequests: 120, windowSeconds: 60 },
  dropboxComplete: { prefix: "dropbox_complete", maxRequests: 60, windowSeconds: 3600 },
  dropboxSlotReview: { prefix: "dropbox_slot_review", maxRequests: 120, windowSeconds: 300 },
  dropboxChaseManage: { prefix: "dropbox_chase", maxRequests: 30, windowSeconds: 300 },
  roomInfo: { prefix: "room_info", maxRequests: 120, windowSeconds: 60 },
  roomAccess: { prefix: "room_access", maxRequests: 20, windowSeconds: 300 },
  roomWrite: { prefix: "room_write", maxRequests: 60, windowSeconds: 300 },
  roomItemDownload: { prefix: "room_item_dl", maxRequests: 120, windowSeconds: 300 },
  roomItemComplete: { prefix: "room_item_done", maxRequests: 60, windowSeconds: 300 },
  contactRequest: { prefix: "contact_req", maxRequests: 20, windowSeconds: 3600 },
  stripeWebhook: { prefix: "stripe_webhook", maxRequests: 120, windowSeconds: 60 },
  passkeyRegister: { prefix: "passkey_reg", maxRequests: 20, windowSeconds: 3600 },
  passwordResetRequestIp: { prefix: "pw_reset_ip", maxRequests: 5, windowSeconds: 900 },
  passwordResetRequestEmail: { prefix: "pw_reset_email", maxRequests: 3, windowSeconds: 900 },
  passwordResetComplete: { prefix: "pw_reset_done", maxRequests: 10, windowSeconds: 900 },
  emailChangeRequest: { prefix: "email_change_req", maxRequests: 5, windowSeconds: 3600 },
  accountProfileUpdate: { prefix: "acct_profile", maxRequests: 20, windowSeconds: 300 },
  accountExport: { prefix: "acct_export", maxRequests: 5, windowSeconds: 300 },
  accountDelete: { prefix: "acct_delete", maxRequests: 5, windowSeconds: 3600 },
  transferSettingsUpdate: { prefix: "transfer_settings", maxRequests: 30, windowSeconds: 300 },
  transferBulkBurn: { prefix: "transfer_bulk_burn", maxRequests: 10, windowSeconds: 300 },
  roomControlUpdate: { prefix: "room_controls", maxRequests: 20, windowSeconds: 300 },
  batchCreate: { prefix: "batch_create", maxRequests: 10, windowSeconds: 3600 },
  batchTransferInit: { prefix: "batch_tx_init", maxRequests: 150, windowSeconds: 3600 },
  batchSendEmail: { prefix: "batch_send_email", maxRequests: 150, windowSeconds: 3600 },
  batchDropboxInvite: { prefix: "batch_box_invite", maxRequests: 150, windowSeconds: 3600 },
  compliancePackExport: { prefix: "compliance_pack", maxRequests: 10, windowSeconds: 300 },
  auditRead: { prefix: "audit_read", maxRequests: 60, windowSeconds: 60 },
  auditVerify: { prefix: "audit_verify", maxRequests: 20, windowSeconds: 60 },
  webhookTest: { prefix: "webhook_test", maxRequests: 10, windowSeconds: 300 },
  abuseReport: { prefix: "abuse_report", maxRequests: 5, windowSeconds: 3600 },
  betaFeedback: { prefix: "beta_feedback", maxRequests: 6, windowSeconds: 3600 },
  redeemCode: { prefix: "redeem_code", maxRequests: 10, windowSeconds: 3600 },
  operatorAction: { prefix: "operator_action", maxRequests: 60, windowSeconds: 300 },
  operatorAuth: { prefix: "operator_auth", maxRequests: 10, windowSeconds: 900 },
} as const satisfies Record<string, RateLimitPolicy>;

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export interface SlidingWindowInput {
  hitCount: number;
  oldestHitMs: number | null;
  nowMs: number;
  maxRequests: number;
  windowSeconds: number;
}

/**
 * Pure sliding-window evaluation computing whether a request is permitted
 * and the exact `Retry-After` seconds until the oldest in-window hit expires.
 */
export function evaluateSlidingWindow({
  hitCount,
  oldestHitMs,
  nowMs,
  maxRequests,
  windowSeconds,
}: SlidingWindowInput): RateLimitDecision {
  if (hitCount < maxRequests) {
    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - hitCount - 1),
      retryAfterSeconds: 0,
    };
  }

  const retryAfterSeconds =
    oldestHitMs !== null
      ? Math.max(1, Math.ceil((oldestHitMs + windowSeconds * 1000 - nowMs) / 1000))
      : windowSeconds;

  return {
    allowed: false,
    limit: maxRequests,
    remaining: 0,
    retryAfterSeconds,
  };
}

interface RateLimitWindowRow {
  hit_count: number;
  oldest_hit: Date | null;
  db_now: Date;
}

/**
 * Enforces a PostgreSQL-backed sliding-window rate limit serialized per `bucketKey`
 * via `pg_advisory_xact_lock`. Never stores raw IP addresses.
 */
export async function checkRateLimit(params: {
  bucketKey: string;
  maxRequests: number;
  windowSeconds: number;
}): Promise<RateLimitDecision> {
  const { bucketKey, maxRequests, windowSeconds } = params;

  return withTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      bucketKey,
    ]);

    const windowRes = await client.query<RateLimitWindowRow>(
      `SELECT
         COUNT(*)::int AS hit_count,
         MIN(created_at) AS oldest_hit,
         NOW() AS db_now
       FROM rate_limits
       WHERE bucket_key = $1
         AND created_at > NOW() - make_interval(secs => $2)`,
      [bucketKey, windowSeconds],
    );

    const row = windowRes.rows[0];
    const hitCount = row?.hit_count ?? 0;
    const oldestHitMs = row?.oldest_hit ? row.oldest_hit.getTime() : null;
    const nowMs = row?.db_now ? row.db_now.getTime() : Date.now();

    const decision = evaluateSlidingWindow({
      hitCount,
      oldestHitMs,
      nowMs,
      maxRequests,
      windowSeconds,
    });

    if (decision.allowed) {
      await client.query(
        `INSERT INTO rate_limits (bucket_key, expires_at)
         VALUES ($1, NOW() + make_interval(secs => $2))`,
        [bucketKey, windowSeconds],
      );
    }

    return decision;
  });
}

/**
 * Builds a uniform `429 Too Many Requests` response with `Retry-After` and `Cache-Control: no-store`.
 */
export function rateLimitExceededResponse(
  retryAfterSeconds: number,
): NextResponse {
  const safeRetry = Math.max(1, Math.ceil(retryAfterSeconds));
  return NextResponse.json(
    {
      error: "Too many requests. Please try again later.",
      retry_after_seconds: safeRetry,
    },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(safeRetry),
      },
    },
  );
}

/**
 * Checks an IP-scoped rate limit (using salted HMAC IP hash) and returns a `429` response if exceeded.
 */
export async function enforceIpRateLimit(
  request: Request,
  policy: RateLimitPolicy,
): Promise<Response | null> {
  const ipHash = hashClientIp(request);
  const isVerifiedOp = await isRequestFromVerifiedOperator(request);
  const opActor = isVerifiedOp ? { isVerifiedOperator: true } : undefined;
  const tightenHit = await checkActiveSentinelContainment({
    targetType: "ip_hash",
    targetId: ipHash,
    actions: ["rate_limit_tighten"],
    actor: opActor,
  });
  const effectivePolicy = resolveTightenedRateLimit(policy, tightenHit);

  const decision = await checkRateLimit({
    bucketKey: `${effectivePolicy.prefix}:${ipHash}`,
    maxRequests: effectivePolicy.maxRequests,
    windowSeconds: effectivePolicy.windowSeconds,
  });
  if (!decision.allowed) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: `RL:${effectivePolicy.prefix}`,
      statusCode: 429,
      actor: opActor,
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { policy_prefix: effectivePolicy.prefix },
    }).catch(() => undefined);
    return rateLimitExceededResponse(decision.retryAfterSeconds);
  }
  return null;
}

/**
 * Checks a user-scoped rate limit (`user_id`) and returns a `429` response if exceeded.
 */
export async function enforceUserRateLimit(
  userId: string,
  policy: RateLimitPolicy,
): Promise<Response | null> {
  const tightenHit = await checkActiveSentinelContainment({
    targetType: "user",
    targetId: userId,
    actions: ["rate_limit_tighten"],
    actor: { userId },
  });
  const effectivePolicy = resolveTightenedRateLimit(policy, tightenHit);

  const decision = await checkRateLimit({
    bucketKey: `${effectivePolicy.prefix}:${userId}`,
    maxRequests: effectivePolicy.maxRequests,
    windowSeconds: effectivePolicy.windowSeconds,
  });
  if (!decision.allowed) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: `RL:${effectivePolicy.prefix}`,
      statusCode: 429,
      actor: { userId },
      targetType: "user",
      targetId: userId,
      metadata: { policy_prefix: effectivePolicy.prefix },
    }).catch(() => undefined);
    return rateLimitExceededResponse(decision.retryAfterSeconds);
  }
  return null;
}

/**
 * Checks a transfer-scoped rate limit (`transfer_id`) and returns a `429` response if exceeded.
 */
export async function enforceTransferRateLimit(
  transferId: string,
  policy: RateLimitPolicy,
): Promise<Response | null> {
  const decision = await checkRateLimit({
    bucketKey: `${policy.prefix}:${transferId}`,
    maxRequests: policy.maxRequests,
    windowSeconds: policy.windowSeconds,
  });
  return decision.allowed
    ? null
    : rateLimitExceededResponse(decision.retryAfterSeconds);
}

/**
 * Checks an API-key-scoped rate limit (`api_key_id`) and returns a `429` response if exceeded.
 */
export async function enforceApiKeyRateLimit(
  apiKeyId: string,
  policy: RateLimitPolicy,
): Promise<Response | null> {
  const decision = await checkRateLimit({
    bucketKey: `${policy.prefix}:${apiKeyId}`,
    maxRequests: policy.maxRequests,
    windowSeconds: policy.windowSeconds,
  });
  return decision.allowed
    ? null
    : rateLimitExceededResponse(decision.retryAfterSeconds);
}
