import { query } from "@/lib/db";

export interface WebAuthnConfig {
  rpName: string;
  rpID: string;
  origin: string;
}

const WEBAUTHN_CHALLENGE_TTL_SECONDS = 300; // 5 minutes

export type WebAuthnChallengeKind =
  | "register"
  | "login"
  | "operator_unlock"
  | "operator_step_up";

/**
 * Resolves WebAuthn Relying Party configuration from `NEXT_PUBLIC_APP_URL`.
 */
export function getWebAuthnConfig(): WebAuthnConfig {
  const isProd = process.env.NODE_ENV === "production";
  const rawUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    (isProd ? "" : "http://localhost:3000");

  if (!rawUrl) {
    throw new Error(
      "NEXT_PUBLIC_APP_URL environment variable is required in production for WebAuthn.",
    );
  }

  const parsed = new URL(rawUrl);
  return {
    rpName: "Gateward",
    rpID: parsed.hostname,
    origin: parsed.origin,
  };
}

/**
 * Stores a short-lived single-use WebAuthn challenge and returns its UUID.
 */
export async function createWebAuthnChallenge(
  kind: WebAuthnChallengeKind,
  challenge: string,
  userId: string | null,
): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO webauthn_challenges (user_id, challenge, kind, expires_at)
     VALUES ($1, $2, $3, NOW() + make_interval(secs => $4))
     RETURNING id`,
    [userId, challenge, kind, WEBAUTHN_CHALLENGE_TTL_SECONDS],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("Failed to store WebAuthn challenge.");
  }
  return row.id;
}

/**
 * Atomically consumes a single-use WebAuthn challenge if unexpired and matching kind/user.
 */
export async function consumeWebAuthnChallenge(
  challengeId: string,
  kind: WebAuthnChallengeKind,
  userId?: string,
): Promise<string | null> {
  const result = userId
    ? await query<{ challenge: string }>(
        `DELETE FROM webauthn_challenges
         WHERE id = $1
           AND kind = $2
           AND user_id = $3
           AND expires_at > NOW()
         RETURNING challenge`,
        [challengeId, kind, userId],
      )
    : await query<{ challenge: string }>(
        `DELETE FROM webauthn_challenges
         WHERE id = $1
           AND kind = $2
           AND expires_at > NOW()
         RETURNING challenge`,
        [challengeId, kind],
      );

  return result.rows[0]?.challenge ?? null;
}
