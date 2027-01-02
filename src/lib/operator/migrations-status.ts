import { query } from "@/lib/db";
import { hasConfiguredDatabase } from "@/lib/operator/settings";

export interface DatabaseMigrationStatus {
  readonly available: boolean;
  readonly total_files: number;
  readonly applied_count: number;
  readonly pending_files: readonly string[];
  readonly latest_applied: string | null;
}

interface SchemaMilestoneCheck {
  readonly version: string;
  readonly columns: readonly (readonly [table: string, column: string])[];
}

/**
 * Verifies real table/column milestones in `information_schema.columns` so the
 * check stays accurate whether migrations are applied via `npm run db:migrate`
 * or pasted manually into the Supabase SQL Editor (without `schema_migrations`).
 */
const SCHEMA_MILESTONE_CHECKS: readonly SchemaMilestoneCheck[] = [
  {
    version: "0031_system_settings.sql",
    columns: [["system_settings", "maintenance_mode"]],
  },
  {
    version: "0036_totp_mfa.sql",
    columns: [["user_totp_mfa", "user_id"]],
  },
  {
    version: "0037_sentinel_data_foundation.sql",
    columns: [
      ["sentinel_rule_configs", "rule_key"],
      ["sentinel_containments", "id"],
    ],
  },
  {
    version: "0046_sentinel_feedback_and_access_codes.sql",
    columns: [
      ["beta_feedback_submissions", "id"],
      ["operator_access_codes", "id"],
    ],
  },
  {
    version: "0047_dropbox_partial_submission.sql",
    columns: [["dropboxes", "allow_partial_submission"]],
  },
  {
    version: "0048_beta_tags_and_pricing_controls.sql",
    columns: [
      ["users", "signed_up_during_beta"],
      ["system_settings", "show_public_pricing"],
      ["system_settings", "show_billing_interval_toggle"],
    ],
  },
  {
    version: "0049_sentinel_site_feature_controls.sql",
    columns: [
      ["system_settings", "beta_feedback_enabled"],
      ["system_settings", "access_codes_enabled"],
      ["system_settings", "early_access_requests_enabled"],
    ],
  },
  {
    version: "0050_signup_auto_access_codes.sql",
    columns: [
      ["system_settings", "signup_auto_code_enabled"],
      ["system_settings", "signup_auto_code_tier"],
      ["system_settings", "signup_auto_code_duration_days"],
      ["system_settings", "signup_auto_code_prefix"],
      ["system_settings", "signup_auto_code_audience"],
      ["system_settings", "signup_auto_code_allowed_domains"],
      ["system_settings", "signup_auto_code_claim_window_days"],
      ["system_settings", "signup_auto_code_max_issued"],
      ["system_settings", "signup_auto_code_skip_org_invites"],
      ["operator_access_codes", "source"],
      ["operator_access_codes", "assigned_user_id"],
    ],
  },
];

export const SCHEMA_CHECK_TABLES: readonly string[] = Array.from(
  new Set(
    SCHEMA_MILESTONE_CHECKS.flatMap((check) =>
      check.columns.map(([table]) => table),
    ),
  ),
);

export const ALL_SCHEMA_CHECK_COLUMNS: readonly (readonly [string, string])[] =
  SCHEMA_MILESTONE_CHECKS.flatMap((check) => check.columns);

export async function getDatabaseMigrationStatus(): Promise<DatabaseMigrationStatus> {
  const total = SCHEMA_MILESTONE_CHECKS.length;
  if (!hasConfiguredDatabase()) {
    return {
      available: false,
      total_files: total,
      applied_count: 0,
      pending_files: [],
      latest_applied: null,
    };
  }

  try {
    const res = await query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [SCHEMA_CHECK_TABLES],
    );

    const present = new Set(
      res.rows.map((row) => `${row.table_name}.${row.column_name}`),
    );

    const pendingFiles: string[] = [];
    let appliedCount = 0;
    let latestApplied: string | null = null;

    for (const check of SCHEMA_MILESTONE_CHECKS) {
      const ok = check.columns.every(([table, column]) =>
        present.has(`${table}.${column}`),
      );
      if (ok) {
        appliedCount += 1;
        latestApplied = check.version;
      } else {
        pendingFiles.push(check.version);
      }
    }

    return {
      available: true,
      total_files: total,
      applied_count: appliedCount,
      pending_files: pendingFiles,
      latest_applied: latestApplied,
    };
  } catch {
    return {
      available: false,
      total_files: total,
      applied_count: 0,
      pending_files: [],
      latest_applied: null,
    };
  }
}
