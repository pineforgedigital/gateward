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

export async function GET(): Promise<Response> {
  const [dbOk, storageOk] = await Promise.all([
    checkDatabaseHealth(),
    checkDefaultStorageHealth(),
  ]);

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
