import {
  generateRegistrationOptions,
  type AuthenticatorTransport,
} from "@simplewebauthn/server";
import { getCurrentSession } from "@/lib/auth/session";
import {
  createWebAuthnChallenge,
  getWebAuthnConfig,
} from "@/lib/auth/webauthn";
import { query } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ExistingPasskeyRow {
  id: string;
  transports: string[] | null;
}

export async function POST(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.passkeyRegister,
  );
  if (limited) return limited;

  const config = getWebAuthnConfig();
  const existing = await query<ExistingPasskeyRow>(
    `SELECT id, transports FROM passkeys WHERE user_id = $1`,
    [session.user.id],
  );

  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    userName: session.user.email,
    userID: new TextEncoder().encode(session.user.id),
    attestationType: "none",
    excludeCredentials: existing.rows.map((row) => ({
      id: row.id,
      transports: (row.transports ?? undefined) as
        | AuthenticatorTransport[]
        | undefined,
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });

  const challengeId = await createWebAuthnChallenge(
    "register",
    options.challenge,
    session.user.id,
  );

  return jsonNoStore({
    challenge_id: challengeId,
    options: {
      ...options,
      extensions: {
        ...(options.extensions ?? {}),
        prf: {},
      },
    },
  });
}
