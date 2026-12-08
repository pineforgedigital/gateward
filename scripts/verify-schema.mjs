import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

function stripSqlLineComments(sql) {
  let out = "";
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      continue;
    }
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        i += 1;
      }
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

function findMatchingParen(sql, openIndex) {
  let depth = 0;
  let inSingleQuote = false;
  for (let i = openIndex; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inSingleQuote) {
      if (ch === "'" && next === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function splitTopLevelCommas(body) {
  const items = [];
  let start = 0;
  let depth = 0;
  let inSingleQuote = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const next = body[i + 1];
    if (inSingleQuote) {
      if (ch === "'" && next === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      items.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (start < body.length) {
    items.push(body.slice(start));
  }
  return items;
}

const TABLE_CONSTRAINT_KEYWORDS = new Set([
  "constraint",
  "primary",
  "unique",
  "check",
  "foreign",
  "exclude",
]);

function extractInListLiterals(blockText, columnName) {
  const pattern = new RegExp(`\\b${columnName}\\s+IN\\s*\\(`, "i");
  const match = pattern.exec(blockText);
  if (!match) {
    return new Set();
  }
  const openParenIdx = match.index + match[0].length - 1;
  const closeParenIdx = findMatchingParen(blockText, openParenIdx);
  if (closeParenIdx === -1) {
    return new Set();
  }
  const inner = blockText.slice(openParenIdx + 1, closeParenIdx);
  const values = new Set();
  for (const m of inner.matchAll(/'((?:[^']|'')*)'/g)) {
    values.add(m[1].replaceAll("''", "'"));
  }
  return values;
}

/**
 * Parses `src/lib/db/schema.sql` into expected tables/columns, indexes,
 * named foreign keys, check constraint enum sets, and seeded rule keys.
 */
export function parseExpectedSchema(schemaSql) {
  const cleanSql = stripSqlLineComments(schemaSql);
  const tables = new Map();
  const indexes = new Set();
  const foreignKeys = new Set();
  let governanceEventTypes = new Set();
  let webauthnKinds = new Set();
  const sentinelRuleKeys = new Set();

  const createTableRe =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/gi;
  let tableMatch;
  while ((tableMatch = createTableRe.exec(cleanSql)) !== null) {
    const tableName = tableMatch[1].toLowerCase();
    const openIdx = tableMatch.index + tableMatch[0].length - 1;
    const closeIdx = findMatchingParen(cleanSql, openIdx);
    if (closeIdx === -1) {
      throw new Error(`Unbalanced parentheses in CREATE TABLE ${tableName}`);
    }
    const body = cleanSql.slice(openIdx + 1, closeIdx);
    const cols = tables.get(tableName) ?? new Set();
    for (const rawItem of splitTopLevelCommas(body)) {
      const trimmed = rawItem.trim();
      if (!trimmed) continue;
      const identMatch = trimmed.match(/^"?([a-zA-Z_][a-zA-Z0-9_]*)"?\s+/);
      if (!identMatch) continue;
      const token = identMatch[1].toLowerCase();
      if (TABLE_CONSTRAINT_KEYWORDS.has(token)) continue;
      cols.add(token);
    }
    tables.set(tableName, cols);

    if (tableName === "governance_audit_events") {
      governanceEventTypes = extractInListLiterals(body, "event_type");
    } else if (tableName === "webauthn_challenges") {
      webauthnKinds = extractInListLiterals(body, "kind");
    }
  }

  const indexRe =
    /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s+ON\b/gi;
  let indexMatch;
  while ((indexMatch = indexRe.exec(cleanSql)) !== null) {
    indexes.add(indexMatch[1].toLowerCase());
  }

  const fkRe =
    /ADD\s+CONSTRAINT\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+FOREIGN\s+KEY\b/gi;
  let fkMatch;
  while ((fkMatch = fkRe.exec(cleanSql)) !== null) {
    foreignKeys.add(fkMatch[1].toLowerCase());
  }

  const ruleSeedRe =
    /INSERT\s+INTO\s+sentinel_rule_configs\s*\([^)]+\)\s*VALUES\s*([\s\S]*?)ON\s+CONFLICT/i;
  const ruleSeedMatch = ruleSeedRe.exec(cleanSql);
  if (ruleSeedMatch) {
    for (const rawTuple of splitTopLevelCommas(ruleSeedMatch[1])) {
      const keyMatch = rawTuple.trim().match(/^\(\s*'([^']+)'/);
      if (keyMatch) {
        sentinelRuleKeys.add(keyMatch[1]);
      }
    }
  }

  return {
    tables,
    indexes,
    foreignKeys,
    governanceEventTypes,
    webauthnKinds,
    sentinelRuleKeys,
  };
}

function buildPoolFromEnv(rootDir) {
  loadEnvFile(path.join(rootDir, ".env.local"));
  loadEnvFile(path.join(rootDir, ".env"));

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not set. Define it in the environment, .env.local, or .env before running db:verify.",
    );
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

  return new Pool({
    connectionString: databaseUrl,
    ...(ssl ? { ssl } : {}),
    max: 2,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
}

function normalizeSqlStringValues(pgDef) {
  const values = new Set();
  for (const m of pgDef.matchAll(/'([^']+)'::text/g)) {
    values.add(m[1]);
  }
  if (values.size === 0) {
    for (const m of pgDef.matchAll(/'([^']+)'/g)) {
      values.add(m[1]);
    }
  }
  return values;
}

/**
 * Connects read-only to DATABASE_URL and verifies migrations ledger, tables, columns,
 * indexes, foreign keys, check constraints, and seed rows against `src/lib/db/schema.sql`.
 */
export async function verifyDatabaseSchema() {
  const rootDir = process.cwd();
  const schemaPath = path.join(rootDir, "src", "lib", "db", "schema.sql");
  const migrationsDir = path.join(rootDir, "migrations");

  const schemaSql = fs.readFileSync(schemaPath, "utf8");
  const expected = parseExpectedSchema(schemaSql);

  const migrationFiles = fs.existsSync(migrationsDir)
    ? fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .sort((a, b) => a.localeCompare(b))
    : [];

  const pool = buildPoolFromEnv(rootDir);
  pool.on("error", () => undefined);

  const driftIssues = [];

  try {
    // 1. Verify schema_migrations ledger
    const migTableRes = await pool.query(
      `SELECT EXISTS (
         SELECT 1
         FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name = 'schema_migrations'
       ) AS present`,
    );
    let appliedCount = 0;
    if (!migTableRes.rows[0]?.present) {
      driftIssues.push("Missing table public.schema_migrations");
    } else {
      const appliedRes = await pool.query(
        `SELECT version FROM schema_migrations ORDER BY version ASC`,
      );
      const appliedSet = new Set(appliedRes.rows.map((r) => r.version));
      appliedCount = appliedSet.size;
      for (const file of migrationFiles) {
        if (!appliedSet.has(file)) {
          driftIssues.push(`Unapplied migration file: ${file}`);
        }
      }
      const fileSet = new Set(migrationFiles);
      for (const version of appliedSet) {
        if (!fileSet.has(version)) {
          driftIssues.push(
            `Recorded migration not present in repo: ${version}`,
          );
        }
      }
    }

    // 2. Verify tables and columns
    const colsRes = await pool.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'`,
    );
    const liveTables = new Map();
    for (const row of colsRes.rows) {
      const t = String(row.table_name).toLowerCase();
      const c = String(row.column_name).toLowerCase();
      if (!liveTables.has(t)) liveTables.set(t, new Set());
      liveTables.get(t).add(c);
    }

    let expectedColumnsCount = 0;
    for (const [tableName, expectedCols] of expected.tables.entries()) {
      expectedColumnsCount += expectedCols.size;
      const liveCols = liveTables.get(tableName);
      if (!liveCols) {
        driftIssues.push(`Missing table: public.${tableName}`);
        continue;
      }
      for (const col of expectedCols) {
        if (!liveCols.has(col)) {
          driftIssues.push(`Missing column: public.${tableName}.${col}`);
        }
      }
    }

    // 3. Verify indexes
    const idxRes = await pool.query(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'public'`,
    );
    const liveIndexes = new Set(
      idxRes.rows.map((r) => String(r.indexname).toLowerCase()),
    );
    for (const idx of expected.indexes) {
      if (!liveIndexes.has(idx)) {
        driftIssues.push(`Missing index: ${idx}`);
      }
    }

    // 4. Verify foreign keys & CHECK constraints
    const conRes = await pool.query(
      `SELECT
         c.conrelid::regclass::text AS table_name,
         c.conname,
         c.contype,
         pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c
       JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = 'public'
         AND c.contype IN ('c', 'f')`,
    );

    const liveFks = new Set();
    const checksByTable = new Map();
    for (const row of conRes.rows) {
      const conname = String(row.conname).toLowerCase();
      const tableName = String(row.table_name)
        .replace(/^public\./, "")
        .toLowerCase();
      if (row.contype === "f") {
        liveFks.add(conname);
      } else if (row.contype === "c") {
        if (!checksByTable.has(tableName)) checksByTable.set(tableName, []);
        checksByTable.get(tableName).push({
          conname,
          def: String(row.def),
        });
      }
    }

    for (const fk of expected.foreignKeys) {
      if (!liveFks.has(fk)) {
        driftIssues.push(`Missing foreign key constraint: ${fk}`);
      }
    }

    // Check governance_audit_events.event_type
    const govCheck = (checksByTable.get("governance_audit_events") ?? []).find(
      (c) => c.def.includes("event_type"),
    );
    if (!govCheck) {
      driftIssues.push("Missing governance_audit_events event_type CHECK constraint");
    } else {
      const liveGovEvents = normalizeSqlStringValues(govCheck.def);
      for (const evt of expected.governanceEventTypes) {
        if (!liveGovEvents.has(evt)) {
          driftIssues.push(
            `governance_audit_events CHECK missing event_type '${evt}'`,
          );
        }
      }
    }

    // Check webauthn_challenges.kind
    const webauthnCheck = (checksByTable.get("webauthn_challenges") ?? []).find(
      (c) => c.def.includes("kind"),
    );
    if (!webauthnCheck) {
      driftIssues.push("Missing webauthn_challenges kind CHECK constraint");
    } else {
      const liveKinds = normalizeSqlStringValues(webauthnCheck.def);
      for (const kind of expected.webauthnKinds) {
        if (!liveKinds.has(kind)) {
          driftIssues.push(`webauthn_challenges CHECK missing kind '${kind}'`);
        }
      }
    }

    // Check system_settings 0044 CHECK constraints
    const sysChecks = checksByTable.get("system_settings") ?? [];
    const scopeCheck = sysChecks.find((c) => c.def.includes("maintenance_scope"));
    if (!scopeCheck) {
      driftIssues.push("Missing system_settings maintenance_scope CHECK constraint");
    } else {
      const vals = normalizeSqlStringValues(scopeCheck.def);
      for (const expectedVal of ["full", "read_only", "workspace_only"]) {
        if (!vals.has(expectedVal)) {
          driftIssues.push(
            `system_settings maintenance_scope CHECK missing '${expectedVal}'`,
          );
        }
      }
    }

    const audienceCheck = sysChecks.find((c) =>
      c.def.includes("announcement_audience"),
    );
    if (!audienceCheck) {
      driftIssues.push(
        "Missing system_settings announcement_audience CHECK constraint",
      );
    } else {
      const vals = normalizeSqlStringValues(audienceCheck.def);
      for (const expectedVal of ["all", "public", "workspace", "status_only"]) {
        if (!vals.has(expectedVal)) {
          driftIssues.push(
            `system_settings announcement_audience CHECK missing '${expectedVal}'`,
          );
        }
      }
    }

    const warnCheck = sysChecks.find((c) =>
      c.def.includes("maintenance_warning_seconds"),
    );
    if (
      !warnCheck ||
      !warnCheck.def.includes("0") ||
      !warnCheck.def.includes("3600")
    ) {
      driftIssues.push(
        "Missing or out-of-range system_settings maintenance_warning_seconds CHECK constraint (0..3600)",
      );
    }

    // 5. Verify singleton & seed rows
    if (liveTables.has("system_settings")) {
      const sysRowRes = await pool.query(
        `SELECT id FROM system_settings WHERE id = 1 LIMIT 1`,
      );
      if (sysRowRes.rowCount !== 1) {
        driftIssues.push("Missing singleton row system_settings (id = 1)");
      }
    }

    if (liveTables.has("sentinel_rule_configs")) {
      const ruleRes = await pool.query(
        `SELECT rule_key FROM sentinel_rule_configs`,
      );
      const liveRuleKeys = new Set(ruleRes.rows.map((r) => String(r.rule_key)));
      for (const rk of expected.sentinelRuleKeys) {
        if (!liveRuleKeys.has(rk)) {
          driftIssues.push(`Missing seeded sentinel_rule_configs row: ${rk}`);
        }
      }
    }

    console.log("Gateward Database Schema Verification Summary:");
    console.log(
      `- Migrations ledger: ${appliedCount} applied / ${migrationFiles.length} file(s) in migrations/`,
    );
    console.log(
      `- Schema coverage checked: ${expected.tables.size} table(s), ${expectedColumnsCount} column(s), ${expected.indexes.size} index(es), ${expected.foreignKeys.size} named FK(s)`,
    );
    console.log(
      `- Enum & seed checks: ${expected.governanceEventTypes.size} audit event type(s), ${expected.webauthnKinds.size} WebAuthn kind(s), ${expected.sentinelRuleKeys.size} Sentinel rule(s)`,
    );

    if (driftIssues.length > 0) {
      console.error(
        `\nSCHEMA DRIFT DETECTED (${driftIssues.length} issue(s)):`,
      );
      for (const issue of driftIssues) {
        console.error(`  - ${issue}`);
      }
      return { ok: false, issues: driftIssues };
    }

    console.log("\nOK: Live database matches schema.sql and all migrations cleanly.");
    return { ok: true, issues: [] };
  } finally {
    await pool.end();
  }
}

const isCli =
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? "");

if (isCli) {
  verifyDatabaseSchema()
    .then((res) => {
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
