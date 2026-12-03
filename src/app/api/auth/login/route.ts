import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  verifyAuthVerifier,
  verifyDummyAuthVerifier,
} from "@/lib/auth/password";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { hashEmailForRateLimit } from "@/lib/auth/tokens";
import { loginSchema } from "@/lib/auth/validation";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  checkRateLimit,
  enforceIpRateLimit,
  RATE_LIMITS,
} from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface LoginUserRow {
  id: string;
  email: string;
  password_verifier_hash: string | null;
  public_key: Buffer;
  encrypted_private_key: Buffer;
  suspended_at: Date | null;
  created_at: Date;
}

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  if (await isIpHashBlocked(clientIpHash)) {
    return jsonNoStore(
      { error: "Access denied from this network address." },
      403,
    );
  }

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = loginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ error: "Invalid email or password." }, 400);
  }

  const { email, auth_verifier } = parsed.data;
  const emailDecision = await checkRateLimit({
    bucketKey: `${RATE_LIMITS.authLoginEmail.prefix}:${hashEmailForRateLimit(email)}`,
    maxRequests: RATE_LIMITS.authLoginEmail.maxRequests,
    windowSeconds: RATE_LIMITS.authLoginEmail.windowSeconds,
  });
  if (!emailDecision.allowed) {
    const rateRes = jsonNoStore(
      {
        error: "Too many sign-in attempts. Please wait and try again.",
        retry_after: emailDecision.retryAfterSeconds,
      },
      429,
    );
    rateRes.headers.set(
      "Retry-After",
      String(emailDecision.retryAfterSeconds),
    );
    return rateRes;
  }

  const result = await query<LoginUserRow>(
    `SELECT
       id,
       email,
       password_verifier_hash,
       public_key,
       encrypted_private_key,
       suspended_at,
       created_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email],
  );

  const user = result.rows[0];
  if (!user || !user.password_verifier_hash) {
    await verifyDummyAuthVerifier(auth_verifier);
    return jsonNoStore({ error: "Invalid email or password." }, 401);
  }

  const isValid = await verifyAuthVerifier(
    user.password_verifier_hash,
    auth_verifier,
  );
  if (!isValid) {
    return jsonNoStore({ error: "Invalid email or password." }, 401);
  }

  if (Boolean(user.suspended_at)) {
    return jsonNoStore({ error: "This account has been suspended." }, 403);
  }

  const session = await createSession(user.id, request);
  const response = jsonNoStore({
    user: {
      id: user.id,
      email: user.email,
      publicKeyBase64Url: encodeBase64Url(new Uint8Array(user.public_key)),
      createdAt: user.created_at.toISOString(),
    },
    public_key: encodeBase64Url(new Uint8Array(user.public_key)),
    encrypted_private_key: encodeBase64Url(
      new Uint8Array(user.encrypted_private_key),
    ),
  });
  setSessionCookie(response, session.token, session.expiresAt);
  return response;
}
