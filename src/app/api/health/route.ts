import { query } from "@/lib/db";
import { checkDefaultStorageHealth } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const APP_VERSION = process.env.npm_package_version ?? "0.1.0";
const DB_HEALTH_TIMEOUT_MS = 3000;

async function checkDatabaseHealth(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("DB health check timed out.")),
        DB_HEALTH_TIMEOUT_MS,
      );
    });
    const res = await Promise.race([
      query<{ ok: number }>(`SELECT 1 AS ok`),
      timeoutPromise,
    ]);
    return res.rows[0]?.ok === 1;
  } catch {
    return false;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

const HEALTH_CACHE_TTL_MS = 5_000;

interface CachedHealthSnapshot {
  readonly dbOk: boolean;
  readonly storageOk: boolean;
  readonly expiresAtMs: number;
}

let cachedHealth: CachedHealthSnapshot | null = null;
let inflightHealthCheck: Promise<{ dbOk: boolean; storageOk: boolean }> | null =
  null;

async function getHealthChecks(): Promise<{ dbOk: boolean; storageOk: boolean }> {
  const nowMs = Date.now();
  if (cachedHealth && cachedHealth.expiresAtMs > nowMs) {
    return { dbOk: cachedHealth.dbOk, storageOk: cachedHealth.storageOk };
  }
  if (inflightHealthCheck) {
    return inflightHealthCheck;
  }
  inflightHealthCheck = Promise.all([
    checkDatabaseHealth(),
    checkDefaultStorageHealth(),
  ])
    .then(([dbOk, storageOk]) => {
      cachedHealth = {
        dbOk,
        storageOk,
        expiresAtMs: Date.now() + HEALTH_CACHE_TTL_MS,
      };
      return { dbOk, storageOk };
    })
    .finally(() => {
      inflightHealthCheck = null;
    });
  return inflightHealthCheck;
}

export async function GET(): Promise<Response> {
  const { dbOk, storageOk } = await getHealthChecks();

  const healthy = dbOk && storageOk;
  return jsonNoStore(
    {
      status: healthy ? "ok" : "degraded",
      checks: {
        db: dbOk ? "ok" : "error",
        storage: storageOk ? "ok" : "error",
      },
      version: APP_VERSION,
      uptime_seconds: Math.floor(process.uptime()),
    },
    healthy ? 200 : 503,
  );
}
