import { randomInt } from "node:crypto";
import { hashOtpCode } from "@/lib/auth/password";
import { hashEmailForRateLimit } from "@/lib/auth/tokens";
import { signupOtpRequestSchema } from "@/lib/auth/validation";
import { query, withTransaction } from "@/lib/db";
import { sendEmail } from "@/lib/email/mailer";
import { renderSignupOtpEmail } from "@/lib/email/templates";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import {
  isEmailDomainBlocked,
  isIpHashBlocked,
} from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import {
  checkRateLimit,
  enforceIpRateLimit,
  RATE_LIMITS,
  rateLimitExceededResponse,
} from "@/lib/security/rate-limit";
import { emitSentinelSignal } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export const SIGNUP_OTP_TTL_SECONDS = 600; // 10 minutes
export const SIGNUP_OTP_COOLDOWN_SECONDS = 60;

export async function POST(request: Request): Promise<Response> {
  const { effective: settings, operator } =
    await getEffectiveSystemSettingsForRequest(request);
  if (settings.signupsPaused) {
    return jsonNoStore(
      {
        error:
          "New account signups are temporarily paused. Please try again later.",
        code: "SIGNUPS_PAUSED",
      },
      503,
    );
  }

  const clientIpHash = hashClientIp(request);
  if (!operator.isVerifiedOperator && (await isIpHashBlocked(clientIpHash))) {
    return jsonNoStore(
      {
        error: "Access from this network has been restricted.",
        code: "IP_BLOCKED",
      },
      403,
    );
  }

  const ipLimited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.signupOtpRequestIp,
  );
  if (ipLimited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/signup/otp/request",
      statusCode: 429,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { scope: "ip" },
    }).catch(() => undefined);
    return ipLimited;
  }

  const powBlocked = await enforcePow(request, "auth_signup");
  if (powBlocked) {
    void emitSentinelSignal({
      signalType: "pow.failed",
      severity: "low",
      routeKey: "POST /api/auth/signup/otp/request",
      statusCode: powBlocked.status,
      ruleKey: "network.pow_bypass_burst",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
    }).catch(() => undefined);
    return powBlocked;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = signupOtpRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid signup details provided.",
      },
      400,
    );
  }

  const { first_name, last_name, email } = parsed.data;

  if (await isEmailDomainBlocked(email)) {
    return jsonNoStore(
      {
        error: "Signups from this email domain are not permitted.",
        code: "EMAIL_DOMAIN_BLOCKED",
      },
      403,
    );
  }

  const emailLimit = await checkRateLimit({
    bucketKey: `${RATE_LIMITS.signupOtpRequestEmail.prefix}:${hashEmailForRateLimit(email)}`,
    maxRequests: RATE_LIMITS.signupOtpRequestEmail.maxRequests,
    windowSeconds: RATE_LIMITS.signupOtpRequestEmail.windowSeconds,
  });
  if (!emailLimit.allowed) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/signup/otp/request",
      statusCode: 429,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { scope: "email" },
    }).catch(() => undefined);
    return rateLimitExceededResponse(emailLimit.retryAfterSeconds);
  }

  const existingUserRes = await query<{ id: string }>(
    `SELECT id
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email],
  );
  if (existingUserRes.rows.length > 0) {
    return jsonNoStore({
      ok: true,
      already_registered: true,
      email,
    });
  }

  // Enforce per-email resend cooldown so rapid OTP floods are rejected cleanly.
  const recentOtpRes = await query<{ created_at: Date; db_now: Date }>(
    `SELECT created_at, NOW() AS db_now
     FROM signup_email_otps
     WHERE email = $1
       AND created_at > NOW() - make_interval(secs => $2)
     ORDER BY created_at DESC
     LIMIT 1`,
    [email, SIGNUP_OTP_COOLDOWN_SECONDS],
  );
  const recentOtp = recentOtpRes.rows[0];
  if (recentOtp) {
    const elapsedSec = Math.floor(
      (recentOtp.db_now.getTime() - recentOtp.created_at.getTime()) / 1000,
    );
    const retryAfter = Math.max(1, SIGNUP_OTP_COOLDOWN_SECONDS - elapsedSec);
    const res = jsonNoStore(
      {
        error: `Please wait ${retryAfter} seconds before requesting another verification code.`,
        code: "OTP_COOLDOWN",
        retry_after_seconds: retryAfter,
      },
      429,
    );
    res.headers.set("Retry-After", String(retryAfter));
    return res;
  }

  const otpCode = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const codeHash = await hashOtpCode(otpCode);

  const inserted = await withTransaction(async (client) => {
    await client.query(
      `UPDATE signup_email_otps
       SET consumed_at = NOW()
       WHERE email = $1
         AND consumed_at IS NULL`,
      [email],
    );

    const insertRes = await client.query<{ id: string }>(
      `INSERT INTO signup_email_otps (
         email,
         first_name,
         last_name,
         code_hash,
         expires_at,
         ip_hash
       )
       VALUES ($1, $2, $3, $4, NOW() + make_interval(secs => $5), $6)
       RETURNING id`,
      [
        email,
        first_name,
        last_name,
        codeHash,
        SIGNUP_OTP_TTL_SECONDS,
        clientIpHash,
      ],
    );
    return insertRes.rows[0]!;
  });

  const emailMessage = renderSignupOtpEmail({
    to: email,
    firstName: first_name,
    otpCode,
  });

  try {
    await sendEmail(emailMessage);
  } catch {
    await query(
      `DELETE FROM signup_email_otps
       WHERE id = $1`,
      [inserted.id],
    ).catch(() => undefined);

    return jsonNoStore(
      {
        error:
          "Email delivery is temporarily unavailable. Please try again shortly.",
        code: "EMAIL_TRANSPORT_UNAVAILABLE",
      },
      503,
    );
  }

  return jsonNoStore({
    ok: true,
    already_registered: false,
    email,
    expires_in_seconds: SIGNUP_OTP_TTL_SECONDS,
    cooldown_seconds: SIGNUP_OTP_COOLDOWN_SECONDS,
  });
}
