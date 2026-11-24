import { query } from "@/lib/db";
import { checkDefaultStorageHealth } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const APP_VERSION = process.env.npm_package_version ?? "0.1.0";

async function checkDatabaseHealth(): Promise<boolean> {
  try {
    const res = await query<{ ok: number }>(`SELECT 1 AS ok`);
    return res.rows[0]?.ok === 1;
  } catch {
    return false;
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
