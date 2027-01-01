import {
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { getCurrentSession } from "@/lib/auth/session";
import { passkeyRegisterVerifySchema } from "@/lib/auth/validation";
import {
  consumeWebAuthnChallenge,
  getWebAuthnConfig,
} from "@/lib/auth/webauthn";
import { query } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.passkeyRegister,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = passkeyRegisterVerifySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ error: "Invalid passkey registration payload." }, 400);
  }

  const expectedChallenge = await consumeWebAuthnChallenge(
    parsed.data.challenge_id,
    "register",
    session.user.id,
  );
  if (!expectedChallenge) {
    return jsonNoStore(
      { error: "Passkey registration challenge expired or invalid." },
      400,
    );
  }

  const config = getWebAuthnConfig();
  const registrationResponse = parsed.data.response as RegistrationResponseJSON;

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: registrationResponse,
      expectedChallenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      requireUserVerification: false,
    });
  } catch {
    return jsonNoStore({ error: "Passkey verification failed." }, 400);
  }

  if (!verification.verified || !verification.registrationInfo) {
    return jsonNoStore({ error: "Passkey registration was not verified." }, 400);
  }

  const { credential } = verification.registrationInfo;
  const prfSupported = Boolean(
    (
      registrationResponse as {
        clientExtensionResults?: { prf?: { enabled?: boolean } };
      }
    ).clientExtensionResults?.prf?.enabled,
  );

  const insertedRes = await query<{ id: string }>(
    `INSERT INTO passkeys (
       id,
       user_id,
       public_key,
       counter,
       transports,
       prf_supported,
       label
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      credential.id,
      session.user.id,
      Buffer.from(credential.publicKey),
      credential.counter,
      credential.transports ?? null,
      prfSupported,
      parsed.data.label || "Passkey",
    ],
  );
  if (!insertedRes.rows[0]) {
    return jsonNoStore(
      { error: "This passkey is already registered." },
      409,
    );
  }

  return jsonNoStore(
    {
      verified: true,
      credentialId: credential.id,
      prfSupported,
    },
    201,
  );
}
