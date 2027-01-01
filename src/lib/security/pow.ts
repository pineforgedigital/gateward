import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  countLeadingZeroBits,
  POW_CHALLENGE_HEADER,
  POW_NONCE_HEADER,
  type PowChallengeResponse,
  type PowPurpose,
} from "@/lib/security/pow-shared";
import { resolveOperatorRequestContext } from "@/lib/operator/auth";
import {
  getSystemSettings,
  mergeSettingsWithSandbox,
} from "@/lib/operator/settings";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  resolveSteppedUpPowDifficulty,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export {
  countLeadingZeroBits,
  isValidPowPurpose,
  POW_CHALLENGE_HEADER,
  POW_NONCE_HEADER,
  POW_PURPOSES,
  solvePowChallenge,
  type PowChallengeResponse,
  type PowPurpose,
} from "@/lib/security/pow-shared";

export const POW_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_POW_DIFFICULTY_PROD = 16;
export const DEFAULT_POW_DIFFICULTY_DEV = 12;
export const MAX_POW_DIFFICULTY_BITS = 24;
export const STRICT_POW_DIFFICULTY_BONUS = 4;

interface PowTokenPayload {
  v: 1;
  purpose: PowPurpose;
  difficulty_bits: number;
  nonce: string;
  issued_at: number;
  expires_at: number;
}

export type VerifyPowResult =
  | {
      readonly ok: true;
      readonly challengeNonce: string;
      readonly expiresAt: Date;
      readonly difficultyBits: number;
    }
  | {
      readonly ok: false;
      readonly code: "POW_INVALID" | "POW_EXPIRED";
      readonly error: string;
    };

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

/**
 * Resolves configured SHA-256 leading-zero difficulty bits (`0..24`).
 */
export function resolvePowDifficultyBits(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.POW_DIFFICULTY_BITS?.trim();
  if (raw !== undefined && raw.length > 0 && /^-?\d+$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    return Math.min(MAX_POW_DIFFICULTY_BITS, Math.max(0, parsed));
  }
  return env.NODE_ENV === "production"
    ? DEFAULT_POW_DIFFICULTY_PROD
    : DEFAULT_POW_DIFFICULTY_DEV;
}

function isLocalPowAuditEnvironment(
  env: Record<string, string | undefined>,
): boolean {
  if (env.NODE_ENV !== "production") {
    return true;
  }
  if (env.ALLOW_LOCAL_PROD_AUDIT?.trim().toLowerCase() !== "true") {
    return false;
  }
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl) return false;
  try {
    const host = new URL(appUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Resolves HMAC-SHA256 key material for stateless PoW challenge tokens.
 */
export function resolvePowHmacSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.POW_HMAC_SECRET?.trim();
  if (
    explicit &&
    explicit.length >= 16 &&
    !explicit.toLowerCase().startsWith("replace-with-")
  ) {
    return explicit;
  }
  if (!isLocalPowAuditEnvironment(env)) {
    throw new Error("POW_HMAC_SECRET must be set in production.");
  }
  const pepper = env.IP_HASH_PEPPER?.trim() || "gateward-dev-pow-secret";
  return `gateward-pow-v1:${pepper}`;
}

async function importPowHmacKey(secret: string): Promise<CryptoKey> {
  const keyBytes = utf8Encoder.encode(secret);
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * Issues a stateless HMAC-SHA256 signed PoW challenge bound to `purpose` and expiry.
 */
export async function issuePowChallenge(
  purpose: PowPurpose,
  options?: {
    difficultyBits?: number;
    nowMs?: number;
    ttlMs?: number;
    secret?: string;
  },
): Promise<PowChallengeResponse> {
  const difficultyBits =
    options?.difficultyBits !== undefined
      ? Math.min(MAX_POW_DIFFICULTY_BITS, Math.max(0, Math.floor(options.difficultyBits)))
      : resolvePowDifficultyBits();
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? POW_CHALLENGE_TTL_MS;

  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);

  const payload: PowTokenPayload = {
    v: 1,
    purpose,
    difficulty_bits: difficultyBits,
    nonce: encodeBase64Url(nonceBytes),
    issued_at: nowMs,
    expires_at: nowMs + ttlMs,
  };

  const payloadB64 = encodeBase64Url(utf8Encoder.encode(JSON.stringify(payload)));
  const secret = options?.secret ?? resolvePowHmacSecret();
  const hmacKey = await importPowHmacKey(secret);
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    hmacKey,
    utf8Encoder.encode(payloadB64),
  );
  const sigB64 = encodeBase64Url(new Uint8Array(sigBuf));

  return {
    challenge: `${payloadB64}.${sigB64}`,
    difficulty_bits: difficultyBits,
    expires_at: payload.expires_at,
    purpose,
  };
}

/**
 * Verifies an HMAC-SHA256 PoW challenge token and SHA-256 leading-zero-bit proof.
 */
export async function verifyPowSolution(params: {
  challenge: string;
  nonce: string;
  expectedPurpose: PowPurpose;
  minDifficultyBits?: number;
  nowMs?: number;
  secret?: string;
}): Promise<VerifyPowResult> {
  const challenge = params.challenge.trim();
  const solutionNonce = params.nonce.trim();
  if (!challenge || !solutionNonce || solutionNonce.length > 128) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Invalid Proof-of-Work headers.",
    };
  }

  const dotIdx = challenge.indexOf(".");
  if (dotIdx <= 0 || challenge.indexOf(".", dotIdx + 1) !== -1) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Malformed Proof-of-Work challenge.",
    };
  }

  const payloadB64 = challenge.slice(0, dotIdx);
  const sigB64 = challenge.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Malformed Proof-of-Work challenge.",
    };
  }

  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    sigBytes = decodeBase64Url(sigB64);
  } catch {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Malformed Proof-of-Work signature.",
    };
  }

  const secret = params.secret ?? resolvePowHmacSecret();
  const hmacKey = await importPowHmacKey(secret);
  const validSig = await crypto.subtle.verify(
    "HMAC",
    hmacKey,
    sigBytes,
    utf8Encoder.encode(payloadB64),
  );
  if (!validSig) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Invalid Proof-of-Work challenge signature.",
    };
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(utf8Decoder.decode(decodeBase64Url(payloadB64)));
  } catch {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Invalid Proof-of-Work payload.",
    };
  }

  if (
    typeof parsedPayload !== "object" ||
    parsedPayload === null ||
    !("v" in parsedPayload) ||
    parsedPayload.v !== 1
  ) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Unsupported Proof-of-Work challenge version.",
    };
  }

  const token = parsedPayload as Partial<PowTokenPayload>;
  if (
    token.purpose !== params.expectedPurpose ||
    typeof token.nonce !== "string" ||
    token.nonce.length < 8 ||
    typeof token.difficulty_bits !== "number" ||
    !Number.isInteger(token.difficulty_bits) ||
    token.difficulty_bits < 0 ||
    typeof token.expires_at !== "number" ||
    !Number.isFinite(token.expires_at)
  ) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Proof-of-Work challenge does not match this endpoint.",
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (token.expires_at <= nowMs) {
    return {
      ok: false,
      code: "POW_EXPIRED",
      error: "Proof-of-Work challenge expired. Please retry.",
    };
  }

  const minDifficulty = params.minDifficultyBits ?? resolvePowDifficultyBits();
  if (token.difficulty_bits < minDifficulty) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Proof-of-Work challenge difficulty is below current policy.",
    };
  }

  const digestBuf = await crypto.subtle.digest(
    "SHA-256",
    utf8Encoder.encode(`${challenge}:${solutionNonce}`),
  );
  const leadingZeros = countLeadingZeroBits(new Uint8Array(digestBuf));
  if (leadingZeros < token.difficulty_bits) {
    return {
      ok: false,
      code: "POW_INVALID",
      error: "Proof-of-Work digest does not satisfy required difficulty.",
    };
  }

  return {
    ok: true,
    challengeNonce: token.nonce,
    expiresAt: new Date(token.expires_at),
    difficultyBits: token.difficulty_bits,
  };
}

/**
 * Atomically records a single-use PoW challenge nonce in Postgres so challenges cannot be replayed.
 */
export async function consumePowNonce(
  nonce: string,
  expiresAt: Date,
): Promise<boolean> {
  const res = await query<{ nonce: string }>(
    `INSERT INTO pow_consumed_nonces (nonce, expires_at)
     VALUES ($1, $2)
     ON CONFLICT (nonce) DO NOTHING
     RETURNING nonce`,
    [nonce, expiresAt.toISOString()],
  );
  return res.rowCount === 1;
}

/**
 * Enforces Proof-of-Work headers (`X-Gateward-PoW-Challenge`, `X-Gateward-PoW-Nonce`)
 * unless `POW_DIFFICULTY_BITS=0`. Returns a `403` JSON response on failure or `null` when valid.
 */
export async function enforcePow(
  request: Request,
  purpose: PowPurpose,
  options?: {
    difficultyBits?: number;
    consumeNonceFn?: (nonce: string, expiresAt: Date) => Promise<boolean>;
    secret?: string;
  },
): Promise<Response | null> {
  const baseDifficulty =
    options?.difficultyBits !== undefined
      ? Math.max(0, Math.floor(options.difficultyBits))
      : resolvePowDifficultyBits();
  if (baseDifficulty === 0) {
    return null;
  }

  const ipHash = hashClientIp(request);
  const opCtx = await resolveOperatorRequestContext(request);
  const bypassForOperator = opCtx.isVerifiedOperator && !opCtx.sandbox;
  const opActor = bypassForOperator ? { isVerifiedOperator: true } : undefined;
  let stepUpHit = null;
  let strictBonus = 0;
  if (options?.difficultyBits === undefined) {
    stepUpHit = await checkActiveSentinelContainment({
      targetType: "ip_hash",
      targetId: ipHash,
      actions: ["pow_step_up"],
      actor: opActor,
    });
    if (!bypassForOperator) {
      const liveSettings = await getSystemSettings();
      const effectiveSettings = opCtx.sandbox
        ? mergeSettingsWithSandbox(liveSettings, opCtx.sandbox.draftSettings)
        : liveSettings;
      if (effectiveSettings.powStrictMode) {
        strictBonus = STRICT_POW_DIFFICULTY_BONUS;
      }
    }
  }
  const minDifficulty = Math.min(
    20,
    MAX_POW_DIFFICULTY_BITS,
    resolveSteppedUpPowDifficulty(baseDifficulty, stepUpHit) + strictBonus,
  );

  const challenge = request.headers.get(POW_CHALLENGE_HEADER);
  const nonce = request.headers.get(POW_NONCE_HEADER);
  if (!challenge || !nonce) {
    void emitSentinelSignal({
      signalType: "pow.failed",
      severity: "low",
      routeKey: `POW:${purpose}`,
      statusCode: 403,
      ruleKey: "network.pow_bypass_burst",
      actor: opActor,
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { purpose, code: "POW_REQUIRED" },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error: "Proof-of-Work verification is required.",
        code: "POW_REQUIRED",
      },
      403,
    );
  }

  const verified = await verifyPowSolution({
    challenge,
    nonce,
    expectedPurpose: purpose,
    minDifficultyBits: minDifficulty,
    secret: options?.secret,
  });
  if (!verified.ok) {
    void emitSentinelSignal({
      signalType: "pow.failed",
      severity: "low",
      routeKey: `POW:${purpose}`,
      statusCode: 403,
      ruleKey: "network.pow_bypass_burst",
      actor: opActor,
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { purpose, code: verified.code },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error: verified.error,
        code: verified.code,
      },
      403,
    );
  }

  const consumeFn = options?.consumeNonceFn ?? consumePowNonce;
  const fresh = await consumeFn(verified.challengeNonce, verified.expiresAt);
  if (!fresh) {
    void emitSentinelSignal({
      signalType: "pow.failed",
      severity: "medium",
      routeKey: `POW:${purpose}`,
      statusCode: 403,
      ruleKey: "network.pow_bypass_burst",
      actor: opActor,
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { purpose, code: "POW_REPLAYED" },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error: "Proof-of-Work challenge has already been redeemed.",
        code: "POW_REPLAYED",
      },
      403,
    );
  }

  return null;
}
