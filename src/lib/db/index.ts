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

const DEFAULT_DB_POOL_MAX = 10;
const MIN_DB_POOL_MAX = 1;
const MAX_DB_POOL_MAX = 100;
const DEFAULT_DB_CONNECTION_TIMEOUT_MS = 5_000;
const MIN_DB_CONNECTION_TIMEOUT_MS = 500;
const MAX_DB_CONNECTION_TIMEOUT_MS = 30_000;
const DEFAULT_DB_STATEMENT_TIMEOUT_MS = 30_000;
const MIN_DB_STATEMENT_TIMEOUT_MS = 1_000;
const MAX_DB_STATEMENT_TIMEOUT_MS = 120_000;
const DEFAULT_DB_IDLE_IN_TX_TIMEOUT_MS = 15_000;
const MIN_DB_IDLE_IN_TX_TIMEOUT_MS = 1_000;
const MAX_DB_IDLE_IN_TX_TIMEOUT_MS = 60_000;
const DEFAULT_DB_LOCK_TIMEOUT_MS = 5_000;
const MIN_DB_LOCK_TIMEOUT_MS = 500;
const MAX_DB_LOCK_TIMEOUT_MS = 30_000;

function parseBoundedDbInt(
  rawValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = rawValue?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

export function resolveDatabasePoolMax(
  env: Record<string, string | undefined> = process.env,
): number {
  return parseBoundedDbInt(
    env.DATABASE_POOL_MAX,
    DEFAULT_DB_POOL_MAX,
    MIN_DB_POOL_MAX,
    MAX_DB_POOL_MAX,
  );
}

export function resolveDatabaseConnectionTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number {
  return parseBoundedDbInt(
    env.DATABASE_CONNECTION_TIMEOUT_MS,
    DEFAULT_DB_CONNECTION_TIMEOUT_MS,
    MIN_DB_CONNECTION_TIMEOUT_MS,
    MAX_DB_CONNECTION_TIMEOUT_MS,
  );
}

export function resolveDatabaseStatementTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number {
  return parseBoundedDbInt(
    env.DATABASE_STATEMENT_TIMEOUT_MS,
    DEFAULT_DB_STATEMENT_TIMEOUT_MS,
    MIN_DB_STATEMENT_TIMEOUT_MS,
    MAX_DB_STATEMENT_TIMEOUT_MS,
  );
}

export function resolveDatabaseIdleInTxTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number {
  return parseBoundedDbInt(
    env.DATABASE_IDLE_IN_TX_TIMEOUT_MS,
    DEFAULT_DB_IDLE_IN_TX_TIMEOUT_MS,
    MIN_DB_IDLE_IN_TX_TIMEOUT_MS,
    MAX_DB_IDLE_IN_TX_TIMEOUT_MS,
  );
}

export function resolveDatabaseLockTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number {
  return parseBoundedDbInt(
    env.DATABASE_LOCK_TIMEOUT_MS,
    DEFAULT_DB_LOCK_TIMEOUT_MS,
    MIN_DB_LOCK_TIMEOUT_MS,
    MAX_DB_LOCK_TIMEOUT_MS,
  );
}

/**
 * Returns the shared PostgreSQL connection pool.
 */
export function getPool(): Pool {
  if (!globalThis.__gatewardPgPool) {
    const ssl = resolveDatabaseSslConfig(process.env);
    const pool = new Pool({
      connectionString: resolveDatabaseUrl(),
      ...(ssl ? { ssl } : {}),
      max: resolveDatabasePoolMax(process.env),
      idleTimeoutMillis: 30_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      connectionTimeoutMillis: resolveDatabaseConnectionTimeoutMs(process.env),
      statement_timeout: resolveDatabaseStatementTimeoutMs(process.env),
      idle_in_transaction_session_timeout: resolveDatabaseIdleInTxTimeoutMs(
        process.env,
      ),
      lock_timeout: resolveDatabaseLockTimeoutMs(process.env),
    });
    // Prevent idle-client errors from emitting unhandled 'error' events that crash Node.
    pool.on("error", () => undefined);
    globalThis.__gatewardPgPool = pool;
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
  let rollbackFailed = false;
  let clientErrored = false;
  const onClientError = () => {
    clientErrored = true;
  };
  client.on?.("error", onClientError);
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      rollbackFailed = true;
    }
    throw error;
  } finally {
    client.off?.("error", onClientError);
    client.release(rollbackFailed || clientErrored ? true : undefined);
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
