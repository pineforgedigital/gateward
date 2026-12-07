import {
  generateAuthenticationOptions,
  type AuthenticatorTransport,
} from "@simplewebauthn/server";
import { passkeyLoginOptionsSchema } from "@/lib/auth/validation";
import {
  createWebAuthnChallenge,
  getWebAuthnConfig,
} from "@/lib/auth/webauthn";
import { query } from "@/lib/db";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface CredentialRow {
  id: string;
  transports: string[] | null;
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

  let rawBody: unknown = {};
  const text = await request.text();
  if (text.trim().length > 0) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
  }

  const parsed = passkeyLoginOptionsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ error: "Invalid passkey login request." }, 400);
  }

  let allowCredentials:
    | { id: string; transports?: AuthenticatorTransport[] }[]
    | undefined;

  if (parsed.data.email) {
    const creds = await query<CredentialRow>(
      `SELECT p.id, p.transports
       FROM passkeys p
       JOIN users u ON u.id = p.user_id
       WHERE u.email = $1`,
      [parsed.data.email],
    );
    if (creds.rows.length > 0) {
      allowCredentials = creds.rows.map((row) => ({
        id: row.id,
        transports: (row.transports ?? undefined) as
          | AuthenticatorTransport[]
          | undefined,
      }));
    }
  }

  const config = getWebAuthnConfig();
  const options = await generateAuthenticationOptions({
    rpID: config.rpID,
    userVerification: "preferred",
    allowCredentials,
  });

  const challengeId = await createWebAuthnChallenge(
    "login",
    options.challenge,
    null,
  );

  return jsonNoStore({
    challenge_id: challengeId,
    options,
  });
}
