import { verifyOtpCode } from "@/lib/auth/password";
import { generateOpaqueToken, hashOpaqueToken } from "@/lib/auth/tokens";
import { signupOtpVerifySchema } from "@/lib/auth/validation";
import { query, withTransaction } from "@/lib/db";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  resolveTightenedRateLimit,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export const SIGNUP_OTP_MAX_ATTEMPTS = 5;
export const SIGNUP_VERIFICATION_TOKEN_TTL_SECONDS = 900; // 15 minutes

interface ActiveSignupOtpRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  code_hash: string;
  attempts: number;
}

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
  if (
    !operator.isVerifiedOperator &&
    (await isIpHashBlocked(clientIpHash))
  ) {
    return jsonNoStore(
      {
        error: "Access from this network has been restricted.",
        code: "IP_BLOCKED",
      },
      403,
    );
  }

  const tightenedHit = !operator.isVerifiedOperator
    ? await checkActiveSentinelContainment({
        targetType: "ip_hash",
        targetId: clientIpHash,
        actions: ["rate_limit_tighten"],
      })
    : null;
  const limited = await enforceIpRateLimit(
    request,
    resolveTightenedRateLimit(RATE_LIMITS.signupOtpVerifyIp, tightenedHit),
  );
  if (limited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/signup/otp/verify",
      statusCode: 429,
      ruleKey: "auth.mfa_bruteforce",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
    }).catch(() => undefined);
    return limited;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = signupOtpVerifySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid verification code input.",
      },
      400,
    );
  }

  const { email, otp_code } = parsed.data;

  // Pre-verify Argon2id digest outside the row lock to avoid holding PG locks during KDF work.
  const preRes = await query<{ id: string; code_hash: string }>(
    `SELECT id, code_hash
     FROM signup_email_otps
     WHERE email = $1
       AND consumed_at IS NULL
       AND verified_at IS NULL
       AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [email],
  );
  const preRow = preRes.rows[0] ?? null;
  const preValid = preRow
    ? await verifyOtpCode(preRow.code_hash, otp_code)
    : null;

  const outcome = await withTransaction(async (client) => {
    const lockedRes = await client.query<ActiveSignupOtpRow>(
      `SELECT id, email, first_name, last_name, code_hash, attempts
       FROM signup_email_otps
       WHERE email = $1
         AND consumed_at IS NULL
         AND verified_at IS NULL
         AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [email],
    );

    const activeRow = lockedRes.rows[0];
    if (!activeRow) {
      return { kind: "missing_or_expired" as const };
    }

    if (activeRow.attempts >= SIGNUP_OTP_MAX_ATTEMPTS) {
      await client.query(
        `UPDATE signup_email_otps
         SET consumed_at = NOW()
         WHERE id = $1`,
        [activeRow.id],
      );
      return {
        kind: "invalid" as const,
        code: "OTP_LOCKED" as const,
        attemptsRemaining: 0,
      };
    }

    const otpValid =
      preRow &&
      preValid !== null &&
      activeRow.id === preRow.id &&
      activeRow.code_hash === preRow.code_hash
        ? preValid
        : await verifyOtpCode(activeRow.code_hash, otp_code);

    if (!otpValid) {
      const nextAttempts = activeRow.attempts + 1;
      const locked = nextAttempts >= SIGNUP_OTP_MAX_ATTEMPTS;
      await client.query(
        `UPDATE signup_email_otps
         SET attempts = $2::int,
             consumed_at = CASE WHEN $3::boolean THEN NOW() ELSE consumed_at END
         WHERE id = $1`,
        [activeRow.id, nextAttempts, locked],
      );
      return {
        kind: "invalid" as const,
        code: locked ? ("OTP_LOCKED" as const) : ("INVALID_OTP" as const),
        attemptsRemaining: Math.max(0, SIGNUP_OTP_MAX_ATTEMPTS - nextAttempts),
      };
    }

    const rawVerificationToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(rawVerificationToken);

    await client.query(
      `UPDATE signup_email_otps
       SET verified_at = NOW(),
           verification_token_hash = $2,
           token_expires_at = NOW() + make_interval(secs => $3)
       WHERE id = $1`,
      [activeRow.id, tokenHash, SIGNUP_VERIFICATION_TOKEN_TTL_SECONDS],
    );

    return {
      kind: "verified" as const,
      email: activeRow.email,
      firstName: activeRow.first_name,
      lastName: activeRow.last_name,
      signupVerificationToken: rawVerificationToken,
    };
  });

  if (outcome.kind === "missing_or_expired") {
    return jsonNoStore(
      {
        error:
          "Your verification code has expired or is no longer active. Request a new code to continue.",
        code: "OTP_EXPIRED_OR_MISSING",
      },
      400,
    );
  }

  if (outcome.kind === "invalid") {
    void emitSentinelSignal({
      signalType: "auth.mfa_failed",
      severity: outcome.code === "OTP_LOCKED" ? "medium" : "low",
      routeKey: "POST /api/auth/signup/otp/verify",
      statusCode: 401,
      ruleKey: "auth.mfa_bruteforce",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: {
        code: outcome.code,
        attempts_remaining: outcome.attemptsRemaining,
      },
    }).catch(() => undefined);
    const message =
      outcome.code === "OTP_LOCKED"
        ? "Too many incorrect attempts. Please request a new verification code."
        : `Incorrect verification code. ${outcome.attemptsRemaining} attempt${outcome.attemptsRemaining === 1 ? "" : "s"} remaining.`;
    return jsonNoStore(
      {
        error: message,
        code: outcome.code,
        attempts_remaining: outcome.attemptsRemaining,
      },
      401,
    );
  }

  return jsonNoStore({
    ok: true,
    email: outcome.email,
    first_name: outcome.firstName,
    last_name: outcome.lastName,
    signup_verification_token: outcome.signupVerificationToken,
    expires_in_seconds: SIGNUP_VERIFICATION_TOKEN_TTL_SECONDS,
  });
}
