import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/server";
import { verifyAuthVerifier } from "@/lib/auth/password";
import type { AuthenticatedSession } from "@/lib/auth/session";
import {
  consumeWebAuthnChallenge,
  createWebAuthnChallenge,
  getWebAuthnConfig,
  type WebAuthnChallengeKind,
} from "@/lib/auth/webauthn";
import { encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  isOperatorConsoleUnlocked,
  OPERATOR_UNLOCK_TTL_MINUTES,
} from "@/lib/operator/auth";
import { OperatorActionError } from "@/lib/operator/service";
import { jsonNoStore } from "@/lib/transfers/responses";

export const OPERATOR_STEP_UP_TTL_MINUTES = 10;

export function isOperatorStepUpActive(
  session: AuthenticatedSession,
  nowMs: number = Date.now(),
): boolean {
  if (!session.operatorStepUpUntil) {
    return false;
  }
  const expiresMs = Date.parse(session.operatorStepUpUntil);
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

export type StepUpCheckResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly response: Response };

export function requireOperatorStepUp(
  session: AuthenticatedSession,
  nowMs: number = Date.now(),
): StepUpCheckResult {
  if (isOperatorStepUpActive(session, nowMs)) {
    return { ok: true };
  }
  return {
    ok: false,
    response: jsonNoStore(
      {
        error: "Operator step-up verification required.",
        code: "STEP_UP_REQUIRED",
      },
      403,
    ),
  };
}

export interface OperatorCredentialStatusPayload {
  readonly verified: boolean;
  readonly expires_at: string | null;
  readonly kdf_salt: string | null;
  readonly has_password: boolean;
  readonly has_passkeys: boolean;
  readonly passkey_required: boolean;
  readonly passkey_challenge_id: string | null;
  readonly passkey_options:
    | Awaited<ReturnType<typeof generateAuthenticationOptions>>
    | null;
}

async function fetchOperatorCredentialOptions(params: {
  userId: string;
  active: boolean;
  expiresAt: string | null;
  includePasskeyOptions: boolean;
  challengeKind: Extract<WebAuthnChallengeKind, "operator_unlock" | "operator_step_up">;
}): Promise<OperatorCredentialStatusPayload> {
  const [userRes, passkeysRes] = await Promise.all([
    query<{
      kdf_salt: Buffer | null;
      password_verifier_hash: string | null;
    }>(
      `SELECT kdf_salt, password_verifier_hash
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [params.userId],
    ),
    query<{ id: string; transports: string[] | null }>(
      `SELECT id, transports
       FROM passkeys
       WHERE user_id = $1`,
      [params.userId],
    ),
  ]);

  const userRow = userRes.rows[0];
  const passkeys = passkeysRes.rows;
  const hasPasskeys = passkeys.length > 0;

  let challengeId: string | null = null;
  let passkeyOptions:
    | Awaited<ReturnType<typeof generateAuthenticationOptions>>
    | null = null;

  if (params.includePasskeyOptions && hasPasskeys) {
    const config = getWebAuthnConfig();
    passkeyOptions = await generateAuthenticationOptions({
      rpID: config.rpID,
      userVerification: "required",
      allowCredentials: passkeys.map((row) => ({
        id: row.id,
        transports: (row.transports ?? undefined) as
          | AuthenticatorTransport[]
          | undefined,
      })),
    });
    challengeId = await createWebAuthnChallenge(
      params.challengeKind,
      passkeyOptions.challenge,
      params.userId,
    );
  }

  return {
    verified: params.active,
    expires_at: params.active ? params.expiresAt : null,
    kdf_salt:
      userRow?.kdf_salt && userRow.kdf_salt.byteLength === 16
        ? encodeBase64Url(new Uint8Array(userRow.kdf_salt))
        : null,
    has_password: Boolean(userRow?.password_verifier_hash),
    has_passkeys: hasPasskeys,
    passkey_required: hasPasskeys,
    passkey_challenge_id: challengeId,
    passkey_options: passkeyOptions,
  };
}

export type OperatorStepUpStatusResult = OperatorCredentialStatusPayload;

export async function getOperatorStepUpStatus(
  session: AuthenticatedSession,
  includePasskeyOptions: boolean = false,
): Promise<OperatorStepUpStatusResult> {
  const active = isOperatorStepUpActive(session);
  return fetchOperatorCredentialOptions({
    userId: session.user.id,
    active,
    expiresAt: session.operatorStepUpUntil ?? null,
    includePasskeyOptions,
    challengeKind: "operator_step_up",
  });
}

export interface OperatorUnlockStatusResult {
  readonly unlocked: boolean;
  readonly expires_at: string | null;
  readonly kdf_salt: string | null;
  readonly has_password: boolean;
  readonly has_passkeys: boolean;
  readonly passkey_required: boolean;
  readonly passkey_challenge_id: string | null;
  readonly passkey_options:
    | Awaited<ReturnType<typeof generateAuthenticationOptions>>
    | null;
}

export async function getOperatorUnlockStatus(
  session: AuthenticatedSession,
  includePasskeyOptions: boolean = false,
): Promise<OperatorUnlockStatusResult> {
  const unlocked = isOperatorConsoleUnlocked(session);
  const payload = await fetchOperatorCredentialOptions({
    userId: session.user.id,
    active: unlocked,
    expiresAt: session.operatorUnlockedUntil ?? null,
    includePasskeyOptions,
    challengeKind: "operator_unlock",
  });
  return {
    unlocked: payload.verified,
    expires_at: payload.expires_at,
    kdf_salt: payload.kdf_salt,
    has_password: payload.has_password,
    has_passkeys: payload.has_passkeys,
    passkey_required: payload.passkey_required,
    passkey_challenge_id: payload.passkey_challenge_id,
    passkey_options: payload.passkey_options,
  };
}

export type VerifyStepUpInput =
  | { mode: "password"; passwordVerifier: string }
  | { mode: "passkey"; challenge_id: string; response: unknown };

async function verifyOperatorCredential(params: {
  userId: string;
  input: VerifyStepUpInput;
  challengeKind: Extract<WebAuthnChallengeKind, "operator_unlock" | "operator_step_up">;
}): Promise<void> {
  const { userId, input, challengeKind } = params;

  if (input.mode === "password") {
    const passkeyCheck = await query<{ exists: number }>(
      `SELECT 1 AS exists
       FROM passkeys
       WHERE user_id = $1
       LIMIT 1`,
      [userId],
    );
    if (passkeyCheck.rows.length > 0) {
      throw new OperatorActionError(
        403,
        "Passkey verification is required because this operator account has passkeys enrolled.",
        "PASSKEY_REQUIRED",
      );
    }

    const userRes = await query<{ password_verifier_hash: string | null }>(
      `SELECT password_verifier_hash
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const verifierHash = userRes.rows[0]?.password_verifier_hash;
    if (!verifierHash) {
      throw new OperatorActionError(400, "Password verification unavailable.");
    }
    const valid = await verifyAuthVerifier(verifierHash, input.passwordVerifier);
    if (!valid) {
      throw new OperatorActionError(401, "Invalid account password.");
    }
    return;
  }

  const rawResponse = input.response;
  if (
    typeof rawResponse !== "object" ||
    rawResponse === null ||
    typeof (rawResponse as { id?: unknown }).id !== "string" ||
    (rawResponse as { id: string }).id.trim().length === 0
  ) {
    throw new OperatorActionError(400, "Malformed passkey verification response.");
  }

  const expectedChallenge = await consumeWebAuthnChallenge(
    input.challenge_id,
    challengeKind,
    userId,
  );
  if (!expectedChallenge) {
    throw new OperatorActionError(
      401,
      "Passkey verification challenge expired or invalid.",
    );
  }

  const authResponse = rawResponse as AuthenticationResponseJSON;
  const passkeyRes = await query<{
    id: string;
    public_key: Buffer;
    counter: string;
    transports: string[] | null;
  }>(
    `SELECT id, public_key, counter, transports
     FROM passkeys
     WHERE id = $1
       AND user_id = $2
     LIMIT 1`,
    [authResponse.id, userId],
  );
  const cred = passkeyRes.rows[0];
  if (!cred) {
    throw new OperatorActionError(401, "Passkey not recognized for user.");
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
        id: cred.id,
        publicKey: new Uint8Array(cred.public_key),
        counter: Number(cred.counter),
        transports: (cred.transports ?? undefined) as
          | AuthenticatorTransport[]
          | undefined,
      },
      requireUserVerification: true,
    });
  } catch {
    throw new OperatorActionError(401, "Passkey verification failed.");
  }
  if (!verification.verified) {
    throw new OperatorActionError(401, "Passkey verification failed.");
  }

  await query(
    `UPDATE passkeys
     SET counter = $2,
         last_used_at = NOW()
     WHERE id = $1`,
    [cred.id, verification.authenticationInfo.newCounter],
  );
}

async function recordFailedOperatorAuthAttempt(params: {
  session: AuthenticatedSession;
  eventType: "operator.unlock_failed" | "operator.step_up_failed";
  mode: VerifyStepUpInput["mode"];
  status: number;
  code?: string;
  ipHash: string;
}): Promise<void> {
  try {
    await withTransaction(async (client) => {
      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: params.session.user.id,
        actorUserId: params.session.user.id,
        eventType: params.eventType,
        targetId: params.session.sessionId,
        metadata: {
          mode: params.mode,
          status: params.status,
          code: params.code ?? null,
        },
        ipHash: params.ipHash,
      });
    });
  } catch {
    // Best-effort audit logging must not mask the primary auth rejection.
  }
}

export async function verifyOperatorStepUp(params: {
  session: AuthenticatedSession;
  input: VerifyStepUpInput;
  ipHash: string;
}): Promise<{ readonly verified: true; readonly expires_at: string }> {
  const { session, input, ipHash } = params;
  try {
    await verifyOperatorCredential({
      userId: session.user.id,
      input,
      challengeKind: "operator_step_up",
    });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      await recordFailedOperatorAuthAttempt({
        session,
        eventType: "operator.step_up_failed",
        mode: input.mode,
        status: err.status,
        code: err.code,
        ipHash,
      });
    }
    throw err;
  }

  const expiresAt = await withTransaction(async (client) => {
    const upd = await client.query<{ operator_step_up_until: Date }>(
      `UPDATE sessions
       SET operator_step_up_until = NOW() + make_interval(mins => $2)
       WHERE id = $1
         AND user_id = $3
         AND expires_at > NOW()
       RETURNING operator_step_up_until`,
      [session.sessionId, OPERATOR_STEP_UP_TTL_MINUTES, session.user.id],
    );
    const row = upd.rows[0];
    if (!row) {
      throw new OperatorActionError(401, "Operator session is no longer active.");
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "operator.step_up_verified",
      targetId: session.sessionId,
      metadata: {
        mode: input.mode,
        ttl_minutes: OPERATOR_STEP_UP_TTL_MINUTES,
      },
      ipHash,
    });

    return row.operator_step_up_until.toISOString();
  });

  return {
    verified: true,
    expires_at: expiresAt,
  };
}

export async function verifyOperatorConsoleUnlock(params: {
  session: AuthenticatedSession;
  input: VerifyStepUpInput;
  ipHash: string;
}): Promise<{ readonly unlocked: true; readonly expires_at: string }> {
  const { session, input, ipHash } = params;
  try {
    await verifyOperatorCredential({
      userId: session.user.id,
      input,
      challengeKind: "operator_unlock",
    });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      await recordFailedOperatorAuthAttempt({
        session,
        eventType: "operator.unlock_failed",
        mode: input.mode,
        status: err.status,
        code: err.code,
        ipHash,
      });
    }
    throw err;
  }

  const expiresAt = await withTransaction(async (client) => {
    const upd = await client.query<{ operator_unlocked_until: Date }>(
      `UPDATE sessions
       SET operator_unlocked_until = NOW() + make_interval(mins => $2)
       WHERE id = $1
         AND user_id = $3
         AND expires_at > NOW()
       RETURNING operator_unlocked_until`,
      [session.sessionId, OPERATOR_UNLOCK_TTL_MINUTES, session.user.id],
    );
    const row = upd.rows[0];
    if (!row) {
      throw new OperatorActionError(401, "Operator session is no longer active.");
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "operator.console_unlocked",
      targetId: session.sessionId,
      metadata: {
        mode: input.mode,
        ttl_minutes: OPERATOR_UNLOCK_TTL_MINUTES,
      },
      ipHash,
    });

    return row.operator_unlocked_until.toISOString();
  });

  return {
    unlocked: true,
    expires_at: expiresAt,
  };
}

export async function lockOperatorConsole(params: {
  session: AuthenticatedSession;
  ipHash: string;
}): Promise<{ readonly locked: true }> {
  const { session, ipHash } = params;

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE sessions
       SET operator_unlocked_until = NULL,
           operator_step_up_until = NULL
       WHERE id = $1
         AND user_id = $2`,
      [session.sessionId, session.user.id],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "operator.console_locked",
      targetId: session.sessionId,
      metadata: {},
      ipHash,
    });
  });

  return { locked: true };
}

export type _UnusedTypeCheck = PublicKeyCredentialCreationOptionsJSON | undefined;
