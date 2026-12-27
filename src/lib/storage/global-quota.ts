import type { PoolClient } from "pg";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import { query } from "@/lib/db";
import {
  dispatchPendingSentinelAlerts,
  isSentinelWebhookConfigured,
} from "@/lib/sentinel/alerts";
import { enqueueSentinelAlert } from "@/lib/sentinel/repository";
import { jsonNoStore } from "@/lib/transfers/responses";

export const DEFAULT_OPEN_BETA_GLOBAL_STORAGE_CAP_BYTES =
  9 * 1024 * 1024 * 1024; // 9 GiB — safe buffer under Cloudflare R2's 10 GB free tier

export const GLOBAL_STORAGE_CAP_ERROR_MESSAGE =
  "Managed encrypted storage capacity is temporarily full. Please try again shortly once expired transfers clear.";

const GIB_BYTES = 1024 * 1024 * 1024;
const DISABLE_VALUES = new Set(["0", "off", "false", "unlimited"]);

export type GlobalStorageQuotaCheckResult =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly activeBytes: number;
      readonly capBytes: number;
      readonly errorMessage: string;
      readonly response: Response;
    };

/**
 * Resolves the hard global ceiling (in bytes) for managed R2 storage.
 * Returns `null` when explicitly disabled or when running outside Open Beta in production.
 */
export function resolveGlobalStorageCapBytes(
  env: Record<string, string | undefined> = process.env,
): number | null {
  const raw = env.MAX_GLOBAL_STORAGE_BYTES?.trim();
  if (raw) {
    if (DISABLE_VALUES.has(raw.toLowerCase())) {
      return null;
    }
    if (/^\d+$/.test(raw)) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  if (env.NODE_ENV === "production" && isFreeOpenBetaEnabled(env)) {
    return DEFAULT_OPEN_BETA_GLOBAL_STORAGE_CAP_BYTES;
  }

  return null;
}

function formatGiB(bytes: number): string {
  return `${(bytes / GIB_BYTES).toFixed(2)} GiB`;
}

async function emitGlobalStorageCapAlerts(params: {
  activeBytes: number;
  requestedBytes: number;
  capBytes: number;
  routeKey: string;
  env: Record<string, string | undefined>;
}): Promise<void> {
  const summary = `Managed R2 storage cap reached — uploads paused (${formatGiB(params.activeBytes)} used + ${formatGiB(params.requestedBytes)} requested > ${formatGiB(params.capBytes)} cap on ${params.routeKey}).`;
  const payload = {
    summary,
    extra: {
      active_bytes: params.activeBytes,
      requested_bytes: params.requestedBytes,
      cap_bytes: params.capBytes,
      route_key: params.routeKey,
    },
  };

  await enqueueSentinelAlert({
    dedupeKey: "storage:global_cap_reached:console",
    channel: "console",
    severity: "critical",
    ruleKey: null,
    cooldownMinutes: 60,
    payload,
  });

  await enqueueSentinelAlert({
    dedupeKey: "storage:global_cap_reached:email",
    channel: "email",
    severity: "critical",
    ruleKey: null,
    cooldownMinutes: 60,
    payload,
  });

  if (isSentinelWebhookConfigured(params.env)) {
    await enqueueSentinelAlert({
      dedupeKey: "storage:global_cap_reached:webhook",
      channel: "webhook",
      severity: "critical",
      ruleKey: null,
      cooldownMinutes: 60,
      payload,
    });
  }

  await dispatchPendingSentinelAlerts({ limit: 5, env: params.env });
}

/**
 * Enforces a hard global storage circuit breaker before issuing managed R2 presigned URLs.
 * BYOS organization transfers (`storageOrgId !== null`) bypass this check completely.
 */
export async function checkGlobalManagedStorageQuota(params: {
  readonly additionalBytes: number;
  readonly storageOrgId: string | null;
  readonly routeKey: string;
  readonly client?: Pick<PoolClient, "query">;
  readonly env?: Record<string, string | undefined>;
}): Promise<GlobalStorageQuotaCheckResult> {
  if (params.storageOrgId !== null) {
    return { allowed: true };
  }

  const env = params.env ?? process.env;
  const capBytes = resolveGlobalStorageCapBytes(env);
  if (capBytes === null) {
    return { allowed: true };
  }

  const baseSql = `SELECT
     (
       SELECT COALESCE(SUM(total_size_bytes), 0)::bigint
       FROM transfers
       WHERE storage_org_id IS NULL
         AND (
           status IN ('pending', 'active')
           OR (status IN ('expired', 'burned') AND storage_purged_at IS NULL)
         )
     )
     +
     (
       SELECT COALESCE(SUM(ri.total_size_bytes), 0)::bigint
       FROM room_items ri
       JOIN exchange_rooms er ON er.id = ri.room_id
       WHERE er.storage_org_id IS NULL
         AND er.storage_purged_at IS NULL
         AND ri.kind = 'file'
         AND ri.status IN ('pending', 'active')
     ) AS managed_bytes`;

  if (params.client) {
    // Acquire the advisory lock in its own statement BEFORE querying usage so
    // Postgres takes a fresh READ COMMITTED MVCC snapshot after the lock is held.
    await params.client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('gateward:global-storage-quota', 0))`,
    );
  }

  const res = params.client
    ? await params.client.query<{ managed_bytes: string | number }>(baseSql)
    : await query<{ managed_bytes: string | number }>(baseSql);

  const rawBytes = res.rows[0]?.managed_bytes ?? 0;
  const parsedBytes = Number(rawBytes);
  const activeBytes = Number.isFinite(parsedBytes) && parsedBytes > 0 ? parsedBytes : 0;
  const requestedBytes = Math.max(0, params.additionalBytes);

  if (activeBytes + requestedBytes > capBytes) {
    void emitGlobalStorageCapAlerts({
      activeBytes,
      requestedBytes,
      capBytes,
      routeKey: params.routeKey,
      env,
    }).catch(() => undefined);

    const response = jsonNoStore(
      {
        error: GLOBAL_STORAGE_CAP_ERROR_MESSAGE,
        code: "GLOBAL_STORAGE_CAP_REACHED",
      },
      503,
    );
    response.headers.set("Retry-After", "300");

    return {
      allowed: false,
      activeBytes,
      capBytes,
      errorMessage: GLOBAL_STORAGE_CAP_ERROR_MESSAGE,
      response,
    };
  }

  return { allowed: true };
}
