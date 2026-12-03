import { encodeBase64Url, decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { hashAuthVerifier } from "@/lib/auth/password";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { signupSchema } from "@/lib/auth/validation";
import { LEGAL_TERMS_VERSION } from "@/lib/legal/config";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import {
  isEmailDomainBlocked,
  isIpHashBlocked,
} from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface InsertedUserRow {
  id: string;
  email: string;
  public_key: Buffer;
  created_at: Date;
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

  if (!operator.isVerifiedOperator && (await isIpHashBlocked(hashClientIp(request)))) {
    return jsonNoStore(
      {
        error: "Access from this network has been restricted.",
        code: "IP_BLOCKED",
      },
      403,
    );
  }

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const powBlocked = await enforcePow(request, "auth_signup");
  if (powBlocked) return powBlocked;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = signupSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid signup parameters.",
      },
      400,
    );
  }

  const {
    email,
    auth_verifier,
    kdf_salt,
    public_key,
    encrypted_private_key,
    recovery_encrypted_private_key,
  } = parsed.data;

  if (await isEmailDomainBlocked(email)) {
    return jsonNoStore(
      {
        error: "Signups from this email domain are not permitted.",
        code: "EMAIL_DOMAIN_BLOCKED",
      },
      403,
    );
  }

  const passwordVerifierHash = await hashAuthVerifier(auth_verifier);

  let createdUser: InsertedUserRow | undefined;
  try {
    createdUser = await withTransaction(async (client) => {
      const result = await client.query<InsertedUserRow>(
        `INSERT INTO users (
           email,
           password_verifier_hash,
           kdf_salt,
           public_key,
           encrypted_private_key,
           recovery_encrypted_private_key,
           terms_accepted_at,
           terms_version
         )
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
         RETURNING id, email, public_key, created_at`,
        [
          email,
          passwordVerifierHash,
          Buffer.from(decodeBase64Url(kdf_salt)),
          Buffer.from(decodeBase64Url(public_key)),
          Buffer.from(decodeBase64Url(encrypted_private_key)),
          Buffer.from(decodeBase64Url(recovery_encrypted_private_key)),
          LEGAL_TERMS_VERSION,
        ],
      );
      const created = result.rows[0];
      if (!created) {
        return undefined;
      }

      await client.query(
        `INSERT INTO user_keys (
           user_id,
           version,
           public_key,
           encrypted_private_key,
           recovery_encrypted_private_key,
           status
         )
         VALUES ($1, 1, $2, $3, $4, 'active')`,
        [
          created.id,
          Buffer.from(decodeBase64Url(public_key)),
          Buffer.from(decodeBase64Url(encrypted_private_key)),
          Buffer.from(decodeBase64Url(recovery_encrypted_private_key)),
        ],
      );

      return created;
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return jsonNoStore(
        { error: "An account with this email already exists." },
        409,
      );
    }
    throw error;
  }

  if (!createdUser) {
    return jsonNoStore({ error: "Failed to create account." }, 500);
  }

  const session = await createSession(createdUser.id, request);
  const response = jsonNoStore(
    {
      user: {
        id: createdUser.id,
        email: createdUser.email,
        publicKeyBase64Url: encodeBase64Url(
          new Uint8Array(createdUser.public_key),
        ),
        createdAt: createdUser.created_at.toISOString(),
      },
    },
    201,
  );
  setSessionCookie(response, session.token, session.expiresAt);
  return response;
}
