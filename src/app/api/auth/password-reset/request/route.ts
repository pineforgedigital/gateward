import { z } from "zod";
import {
  generateOpaqueToken,
  hashEmailForRateLimit,
  hashOpaqueToken,
} from "@/lib/auth/tokens";
import { emailSchema } from "@/lib/auth/validation";
import { query, withTransaction } from "@/lib/db";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { renderPasswordResetEmail } from "@/lib/email/templates";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import {
  checkRateLimit,
  enforceIpRateLimit,
  RATE_LIMITS,
} from "@/lib/security/rate-limit";
import { emitSentinelSignal } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const requestPasswordResetSchema = z.object({
  email: emailSchema,
});

function resolveAppOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  const powFailure = await enforcePow(request, "password_reset");
  if (powFailure) {
    void emitSentinelSignal({
      signalType: "pow.failed",
      severity: "low",
      routeKey: "POST /api/auth/password-reset/request",
      statusCode: powFailure.status,
      ruleKey: "network.pow_bypass_burst",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
    }).catch(() => undefined);
    return powFailure;
  }

  const ipLimited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.passwordResetRequestIp,
  );
  if (ipLimited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/password-reset/request",
      statusCode: 429,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { scope: "ip" },
    }).catch(() => undefined);
    return ipLimited;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = requestPasswordResetSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Enter a valid email address.",
      },
      400,
    );
  }

  const normalizedEmail = parsed.data.email;
  const emailBucket = `${RATE_LIMITS.passwordResetRequestEmail.prefix}:${hashEmailForRateLimit(normalizedEmail)}`;
  const emailDecision = await checkRateLimit({
    bucketKey: emailBucket,
    maxRequests: RATE_LIMITS.passwordResetRequestEmail.maxRequests,
    windowSeconds: RATE_LIMITS.passwordResetRequestEmail.windowSeconds,
  });
  if (!emailDecision.allowed) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/password-reset/request",
      statusCode: 200,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { scope: "email" },
    }).catch(() => undefined);
    return jsonNoStore({
      ok: true,
      message:
        "If an account exists for that email, a password reset link has been sent.",
    });
  }

  const userRes = await query<{ id: string; email: string }>(
    `SELECT id, email
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [normalizedEmail],
  );
  const user = userRes.rows[0];
  if (user && !isOperatorEmail(user.email)) {
    const rawToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(rawToken);

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE password_reset_tokens
         SET consumed_at = NOW()
         WHERE user_id = $1
           AND consumed_at IS NULL`,
        [user.id],
      );
      await client.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '30 minutes')`,
        [user.id, tokenHash],
      );
    });

    const resetUrl = `${resolveAppOrigin(request)}/reset-password#${rawToken}`;
    const emailMsg = renderPasswordResetEmail({
      to: user.email,
      resetUrl,
    });
    await sendEmailWithRetryFallback(emailMsg);
  }

  return jsonNoStore({
    ok: true,
    message:
      "If an account exists for that email, a password reset link has been sent.",
  });
}
