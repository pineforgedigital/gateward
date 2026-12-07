import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Pool } = pg;

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const withoutExport = trimmed.startsWith("export ")
      ? trimmed.slice("export ".length).trim()
      : trimmed;
    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = withoutExport.slice(0, eqIndex).trim();
    let value = withoutExport.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

async function runMigrations() {
  const rootDir = process.cwd();
  loadEnvFile(path.join(rootDir, ".env.local"));
  loadEnvFile(path.join(rootDir, ".env"));

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not set. Define it in the environment, .env.local, or .env before running db:migrate."
    );
  }

  const migrationsDir = path.join(rootDir, "migrations");
  if (!fs.existsSync(migrationsDir)) {
    console.log("No migrations directory found; nothing to apply.");
    return;
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    console.log("No .sql migration files found; nothing to apply.");
    return;
  }

  const rawCa = process.env.DATABASE_SSL_CA?.trim();
  let ssl;
  if (rawCa) {
    const pem = rawCa.includes("-----BEGIN CERTIFICATE-----")
      ? rawCa.replace(/\\n/g, "\n")
      : Buffer.from(rawCa, "base64").toString("utf8");
    ssl = {
      ca: pem.includes("-----BEGIN CERTIFICATE-----")
        ? pem
        : rawCa.replace(/\\n/g, "\n"),
      rejectUnauthorized: true,
    };
  } else if (
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() === "false"
  ) {
    ssl = { rejectUnauthorized: false };
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    ...(ssl ? { ssl } : {}),
    max: 2,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  pool.on("error", () => undefined);

  const lockClient = await pool.connect();
  let lockErrored = false;
  lockClient.on("error", () => {
    lockErrored = true;
  });

  try {
    await lockClient.query(
      "SELECT pg_advisory_lock(hashtextextended('gateward:migrations', 0))",
    );

    await lockClient.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedResult = await lockClient.query(
      "SELECT version FROM schema_migrations ORDER BY version ASC"
    );
    const appliedVersions = new Set(appliedResult.rows.map((row) => row.version));

    let appliedCount = 0;

    for (const file of files) {
      if (appliedVersions.has(file)) {
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      const client = await pool.connect();
      let rollbackFailed = false;
      let clientErrored = false;
      client.on("error", () => {
        clientErrored = true;
      });

      try {
        console.log(`Applying migration ${file}...`);
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1)",
          [file]
        );
        await client.query("COMMIT");
        appliedCount += 1;
        console.log(`Applied migration ${file}.`);
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch {
          rollbackFailed = true;
        }
        throw err;
      } finally {
        client.release(rollbackFailed || clientErrored ? true : undefined);
      }
    }

    if (appliedCount === 0) {
      console.log("Database schema is up to date.");
    } else {
      console.log(`Applied ${appliedCount} migration(s) successfully.`);
    }
  } finally {
    await lockClient
      .query(
        "SELECT pg_advisory_unlock(hashtextextended('gateward:migrations', 0))",
      )
      .catch(() => {
        lockErrored = true;
      });
    lockClient.release(lockErrored ? true : undefined);
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
