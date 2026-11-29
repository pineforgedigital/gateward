import { cleanupLeftoverPlaywrightUsers, createTestPool } from "./helpers/cleanup";
import { clearMailpit } from "./helpers/mailpit";

const S3_ENDPOINT = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const MAILPIT_API_URL =
  process.env.MAILPIT_API_URL ?? "http://127.0.0.1:8025";

async function checkPostgres(): Promise<void> {
  const pool = createTestPool();
  try {
    await pool.query("SELECT 1");
  } catch (err) {
    throw new Error(
      `PostgreSQL is not reachable (${err instanceof Error ? err.message : String(err)}). Run 'docker compose up -d' first.`,
    );
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function checkHttpHealth(url: string, serviceName: string): Promise<void> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    throw new Error(
      `${serviceName} is not reachable at ${url} (${err instanceof Error ? err.message : String(err)}). Run 'docker compose up -d' first.`,
    );
  }
}

export default async function globalSetup(): Promise<void> {
  await checkPostgres();
  await checkHttpHealth(`${S3_ENDPOINT}/minio/health/live`, "MinIO");
  await checkHttpHealth(`${MAILPIT_API_URL}/api/v1/messages`, "Mailpit");

  await cleanupLeftoverPlaywrightUsers();
  await clearMailpit();
}
