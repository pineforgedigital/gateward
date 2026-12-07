import {
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
} from "@simplewebauthn/server";
import { encodeBase64Url } from "@/lib/crypto";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { passkeyLoginVerifySchema } from "@/lib/auth/validation";
import {
  consumeWebAuthnChallenge,
  getWebAuthnConfig,
} from "@/lib/auth/webauthn";
import { query } from "@/lib/db";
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

interface PasskeyLoginRow {
  credential_id: string;
  credential_public_key: Buffer;
  counter: string;
  transports: string[] | null;
  user_id: string;
  email: string;
  user_public_key: Buffer;
  encrypted_private_key: Buffer;
  suspended_at: Date | null;
  user_created_at: Date;
}

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  if (await isIpHashBlocked(clientIpHash)) {
    return jsonNoStore(
      { error: "Access denied from this network address." },
      403,
    );
  }

  const tightenedHit = await checkActiveSentinelContainment({
    targetType: "ip_hash",
    targetId: clientIpHash,
    actions: ["rate_limit_tighten"],
  });
  const limited = await enforceIpRateLimit(
    request,
    resolveTightenedRateLimit(RATE_LIMITS.auth, tightenedHit),
  );
  if (limited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/passkeys/login/verify",
      statusCode: 429,
      ruleKey: "auth.credential_stuffing",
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

  const parsed = passkeyLoginVerifySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ error: "Invalid passkey login payload." }, 400);
  }

  const expectedChallenge = await consumeWebAuthnChallenge(
    parsed.data.challenge_id,
    "login",
  );
  if (!expectedChallenge) {
    void emitSentinelSignal({
      signalType: "auth.login_failed",
      severity: "low",
      routeKey: "POST /api/auth/passkeys/login/verify",
      statusCode: 401,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { reason: "challenge_invalid" },
    }).catch(() => undefined);
    return jsonNoStore(
      { error: "Passkey login challenge expired or invalid." },
      401,
    );
  }

  const authResponse = parsed.data.response as AuthenticationResponseJSON;
  const lookup = await query<PasskeyLoginRow>(
    `SELECT
       p.id AS credential_id,
       p.public_key AS credential_public_key,
       p.counter,
       p.transports,
       u.id AS user_id,
       u.email,
       u.public_key AS user_public_key,
       u.encrypted_private_key,
       u.suspended_at,
       u.created_at AS user_created_at
     FROM passkeys p
     JOIN users u ON u.id = p.user_id
     WHERE p.id = $1
     LIMIT 1`,
    [authResponse.id],
  );

  const row = lookup.rows[0];
  if (!row) {
    void emitSentinelSignal({
      signalType: "auth.login_failed",
      severity: "low",
      routeKey: "POST /api/auth/passkeys/login/verify",
      statusCode: 401,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { reason: "credential_unknown" },
    }).catch(() => undefined);
    return jsonNoStore({ error: "Passkey not recognized." }, 401);
  }

  const config = getWebAuthnConfig();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: authResponse,
      expectedChallenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      credential: {
        id: row.credential_id,
        publicKey: new Uint8Array(row.credential_public_key),
        counter: Number(row.counter),
        transports: (row.transports ?? undefined) as
          | AuthenticatorTransport[]
          | undefined,
      },
      requireUserVerification: false,
    });
  } catch {
    void emitSentinelSignal({
      signalType: "auth.login_failed",
      severity: "low",
      routeKey: "POST /api/auth/passkeys/login/verify",
      statusCode: 401,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      actor: { userId: row.user_id, email: row.email },
      metadata: { reason: "verification_error" },
    }).catch(() => undefined);
    return jsonNoStore({ error: "Passkey authentication failed." }, 401);
  }

  if (!verification.verified) {
    void emitSentinelSignal({
      signalType: "auth.login_failed",
      severity: "low",
      routeKey: "POST /api/auth/passkeys/login/verify",
      statusCode: 401,
      ruleKey: "auth.credential_stuffing",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      actor: { userId: row.user_id, email: row.email },
      metadata: { reason: "verification_failed" },
    }).catch(() => undefined);
    return jsonNoStore({ error: "Passkey authentication failed." }, 401);
  }

  if (Boolean(row.suspended_at)) {
    return jsonNoStore({ error: "This account has been suspended." }, 403);
  }

  if (!verification.authenticationInfo.userVerified) {
    const mfaRes = await query<{ enabled_at: Date | null }>(
      `SELECT enabled_at
       FROM user_totp_mfa
       WHERE user_id = $1
         AND enabled_at IS NOT NULL
       LIMIT 1`,
      [row.user_id],
    );
    if (mfaRes.rowCount && mfaRes.rowCount > 0) {
      return jsonNoStore(
        {
          error:
            "Authenticator user verification (biometric or device PIN) is required for TOTP MFA accounts.",
          code: "USER_VERIFICATION_REQUIRED",
        },
        403,
      );
    }
  }

  await query(
    `UPDATE passkeys
     SET counter = $2,
         last_used_at = NOW()
     WHERE id = $1`,
    [row.credential_id, verification.authenticationInfo.newCounter],
  );

  const session = await createSession(row.user_id, request);
  const response = jsonNoStore({
    user: {
      id: row.user_id,
      email: row.email,
      publicKeyBase64Url: encodeBase64Url(new Uint8Array(row.user_public_key)),
      createdAt: row.user_created_at.toISOString(),
    },
    public_key: encodeBase64Url(new Uint8Array(row.user_public_key)),
    encrypted_private_key: encodeBase64Url(
      new Uint8Array(row.encrypted_private_key),
    ),
  });
  setSessionCookie(response, session.token, session.expiresAt);
  return response;
}
