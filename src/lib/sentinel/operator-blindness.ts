import { query } from "@/lib/db";
import {
  isOperatorEmail,
  parseOperatorEmailAllowlist,
} from "@/lib/operator/allowlist";

export const SENTINEL_OPERATOR_CACHE_TTL_MS = 30_000;
export const SENTINEL_OPERATOR_CACHE_MAX_SIZE = 2_000;

interface CachedOperatorStatus {
  readonly excluded: boolean;
  readonly expiresAtMs: number;
}

declare global {
  var __gatewardSentinelOperatorCache:
    | Map<string, CachedOperatorStatus>
    | undefined;
}

const inFlightOperatorLookups = new Map<string, Promise<boolean>>();

function getCacheMap(): Map<string, CachedOperatorStatus> {
  if (!globalThis.__gatewardSentinelOperatorCache) {
    globalThis.__gatewardSentinelOperatorCache = new Map();
  }
  return globalThis.__gatewardSentinelOperatorCache;
}

function pruneAndSetOperatorCache(
  cache: Map<string, CachedOperatorStatus>,
  key: string,
  value: CachedOperatorStatus,
  nowMs: number,
): void {
  if (cache.size >= SENTINEL_OPERATOR_CACHE_MAX_SIZE) {
    for (const [k, entry] of cache.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        cache.delete(k);
      }
    }
    while (cache.size >= SENTINEL_OPERATOR_CACHE_MAX_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

export function invalidateSentinelOperatorCache(): void {
  globalThis.__gatewardSentinelOperatorCache?.clear();
  inFlightOperatorLookups.clear();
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

  const inFlight = inFlightOperatorLookups.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const lookupPromise = (async () => {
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
      const ts = Date.now();
      pruneAndSetOperatorCache(
        cache,
        cacheKey,
        {
          excluded,
          expiresAtMs: ts + SENTINEL_OPERATOR_CACHE_TTL_MS,
        },
        ts,
      );
      return excluded;
    } catch {
      return false;
    } finally {
      inFlightOperatorLookups.delete(cacheKey);
    }
  })();

  inFlightOperatorLookups.set(cacheKey, lookupPromise);
  return lookupPromise;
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
