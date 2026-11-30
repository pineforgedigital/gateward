import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

declare global {
  var __gatewardPgPool: Pool | undefined;
}

const DEV_FALLBACK_DATABASE_URL =
  "postgresql://gateward:gateward_dev_password@localhost:5432/gateward";

function decodeSslCaPem(rawCa: string): string {
  const trimmed = rawCa.trim();
  if (trimmed.includes("-----BEGIN CERTIFICATE-----")) {
    return trimmed.replace(/\\n/g, "\n");
  }
  const decoded = Buffer.from(trimmed, "base64").toString("utf8");
  if (decoded.includes("-----BEGIN CERTIFICATE-----")) {
    return decoded;
  }
  return trimmed.replace(/\\n/g, "\n");
}

/**
 * Resolves explicit TLS options for PostgreSQL (used by Supabase/managed Postgres)
 * when `DATABASE_SSL_CA` or `DATABASE_SSL_REJECT_UNAUTHORIZED` is configured;
 * otherwise returns `undefined` so `pg` honors `DATABASE_URL` query parameters.
 */
export function resolveDatabaseSslConfig(
  env: Record<string, string | undefined> = process.env,
): { ca?: string; rejectUnauthorized: boolean } | undefined {
  const rawCa = env.DATABASE_SSL_CA?.trim();
  if (rawCa) {
    return {
      ca: decodeSslCaPem(rawCa),
      rejectUnauthorized: true,
    };
  }
  if (env.DATABASE_SSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() === "false") {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

function resolveDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    return url;
  }
  if (process.env.NODE_ENV !== "production") {
    return DEV_FALLBACK_DATABASE_URL;
  }
  throw new Error("DATABASE_URL environment variable is required in production.");
}

/**
 * Returns the shared PostgreSQL connection pool.
 */
export function getPool(): Pool {
  if (!globalThis.__gatewardPgPool) {
    const ssl = resolveDatabaseSslConfig(process.env);
    globalThis.__gatewardPgPool = new Pool({
      connectionString: resolveDatabaseUrl(),
      ...(ssl ? { ssl } : {}),
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return globalThis.__gatewardPgPool;
}

/**
 * Executes a parameterized SQL query against the shared PostgreSQL pool.
 */
export function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: readonly unknown[],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params ? [...params] : undefined);
}

/**
 * Runs a callback inside an explicit PostgreSQL transaction (`BEGIN` / `COMMIT` / `ROLLBACK`).
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Gracefully drains and closes the shared PostgreSQL pool (used by standalone workers/scripts).
 */
export async function closePool(): Promise<void> {
  const pool = globalThis.__gatewardPgPool;
  if (!pool) {
    return;
  }
  globalThis.__gatewardPgPool = undefined;
  await pool.end();
}
