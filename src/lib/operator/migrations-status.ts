import fs from "node:fs";
import path from "node:path";
import { query } from "@/lib/db";
import { hasConfiguredDatabase } from "@/lib/operator/settings";

export interface DatabaseMigrationStatus {
  readonly available: boolean;
  readonly total_files: number;
  readonly applied_count: number;
  readonly pending_files: readonly string[];
  readonly latest_applied: string | null;
}

function listLocalMigrationFiles(): string[] {
  try {
    const migrationsDir = path.join(process.cwd(), "migrations");
    if (!fs.existsSync(migrationsDir)) {
      return [];
    }
    return fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * Compares SQL files in `migrations/` against `schema_migrations` so Sentinel
 * can surface pending manual production migrations without blocking rendering.
 */
export async function getDatabaseMigrationStatus(): Promise<DatabaseMigrationStatus> {
  const files = listLocalMigrationFiles();
  if (!hasConfiguredDatabase() || files.length === 0) {
    return {
      available: false,
      total_files: files.length,
      applied_count: 0,
      pending_files: [],
      latest_applied: null,
    };
  }

  try {
    const res = await query<{ version: string }>(
      `SELECT version FROM schema_migrations ORDER BY version ASC`,
    );
    const appliedSet = new Set(res.rows.map((r) => r.version));
    const pendingFiles = files.filter((f) => !appliedSet.has(f));
    const latestApplied =
      res.rows.length > 0 ? res.rows[res.rows.length - 1]!.version : null;
    const appliedKnownCount = files.filter((f) => appliedSet.has(f)).length;

    return {
      available: true,
      total_files: files.length,
      applied_count: appliedKnownCount,
      pending_files: pendingFiles,
      latest_applied: latestApplied,
    };
  } catch {
    return {
      available: false,
      total_files: files.length,
      applied_count: 0,
      pending_files: [],
      latest_applied: null,
    };
  }
}
