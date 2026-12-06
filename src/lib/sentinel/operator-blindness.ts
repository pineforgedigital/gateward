import { query } from "@/lib/db";
import {
  isOperatorEmail,
  parseOperatorEmailAllowlist,
} from "@/lib/operator/allowlist";

export const SENTINEL_OPERATOR_CACHE_TTL_MS = 30_000;

interface CachedOperatorStatus {
  readonly excluded: boolean;
  readonly expiresAtMs: number;
}

declare global {
  var __gatewardSentinelOperatorCache:
    | Map<string, CachedOperatorStatus>
    | undefined;
}

function getCacheMap(): Map<string, CachedOperatorStatus> {
  if (!globalThis.__gatewardSentinelOperatorCache) {
    globalThis.__gatewardSentinelOperatorCache = new Map();
  }
  return globalThis.__gatewardSentinelOperatorCache;
}

export function invalidateSentinelOperatorCache(): void {
  globalThis.__gatewardSentinelOperatorCache?.clear();
}

export interface SentinelActorContext {
  readonly userId?: string | null;
  readonly email?: string | null;
  readonly emailVerifiedAt?: string | Date | null;
  readonly isVerifiedOperator?: boolean;
}

/**
 * Checks whether a `userId` belongs to a verified `OPERATOR_EMAILS` account.
 * Short-circuits with zero DB queries when `OPERATOR_EMAILS` is unconfigured.
 */
export async function isSentinelExcludedUserId(
  userId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const normalizedId = userId?.trim();
  if (!normalizedId) {
    return false;
  }

  if (parseOperatorEmailAllowlist(env.OPERATOR_EMAILS).size === 0) {
    return false;
  }

  const nowMs = Date.now();
  const cacheKey = `${normalizedId}:${env.OPERATOR_EMAILS ?? ""}`;
  const cache = getCacheMap();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.excluded;
  }

  try {
    const res = await query<{
      email: string;
      email_verified_at: Date | string | null;
    }>(
      `SELECT email, email_verified_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [normalizedId],
    );
    const row = res.rows[0];
    const excluded = Boolean(
      row && row.email_verified_at && isOperatorEmail(row.email, env),
    );
    cache.set(cacheKey, {
      excluded,
      expiresAtMs: nowMs + SENTINEL_OPERATOR_CACHE_TTL_MS,
    });
    return excluded;
  } catch {
    return false;
  }
}

/**
 * Enforces Complete Operator Blindness: verified `OPERATOR_EMAILS` accounts
 * are excluded from Sentinel telemetry recording, baselines, scoring, and
 * automated containments.
 */
export async function isSentinelExcludedActor(
  actor: SentinelActorContext,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (actor.isVerifiedOperator === true) {
    return true;
  }

  if (actor.email !== undefined && actor.email !== null) {
    const hasVerifiedEmail = Boolean(actor.emailVerifiedAt);
    if (hasVerifiedEmail && isOperatorEmail(actor.email, env)) {
      return true;
    }
    if (actor.emailVerifiedAt !== undefined) {
      return false;
    }
  }

  return isSentinelExcludedUserId(actor.userId, env);
}
