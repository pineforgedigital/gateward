import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GOVERNANCE_EVENT_TYPES } from "@/lib/audit/governance";
import { parseExpectedSchema } from "../../../../scripts/verify-schema.mjs";

describe("Database schema verifier parser (scripts/verify-schema.mjs)", () => {
  it("parses all tables, columns, indexes, FKs, enum checks, and seeded rules cleanly from schema.sql", () => {
    const schemaSql = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "db", "schema.sql"),
      "utf8",
    );
    const parsed = parseExpectedSchema(schemaSql);

    // Core + Sentinel + Site Controls tables present
    for (const tableName of [
      "users",
      "transfers",
      "dropboxes",
      "exchange_rooms",
      "system_settings",
      "governance_audit_events",
      "webauthn_challenges",
      "sentinel_rule_configs",
      "sentinel_containments",
      "sentinel_alert_outbox",
      "beta_feedback_submissions",
      "operator_access_codes",
      "operator_access_code_redemptions",
    ]) {
      expect(parsed.tables.has(tableName)).toBe(true);
    }

    // No SQL constraint keyword false-positives captured as column names
    const sysCols = parsed.tables.get("system_settings")!;
    for (const forbidden of ["constraint", "primary", "unique", "check", "foreign"]) {
      expect(sysCols.has(forbidden)).toBe(false);
    }

    // 0044 system_settings columns parsed
    for (const col of [
      "maintenance_mode",
      "maintenance_scope",
      "maintenance_starts_at",
      "maintenance_ends_at",
      "maintenance_auto_end",
      "maintenance_warning_seconds",
      "workspace_writes_paused",
      "api_keys_paused",
      "non_critical_emails_paused",
      "pow_strict_mode",
      "announcement_audience",
      "announcement_cta_label",
      "announcement_cta_href",
      "announcement_expires_at",
    ]) {
      expect(sysCols.has(col)).toBe(true);
    }

    // Indexes (including 0043 additions) & named FKs parsed
    expect(parsed.indexes.has("idx_abuse_reports_target_reporter_created")).toBe(true);
    expect(parsed.indexes.has("idx_sentinel_telemetry_buckets_scope_window")).toBe(true);
    expect(parsed.foreignKeys.has("transfers_checklist_slot_id_fkey")).toBe(true);
    expect(parsed.foreignKeys.has("transfers_matter_id_fkey")).toBe(true);
    expect(parsed.foreignKeys.has("dropboxes_batch_id_fkey")).toBe(true);

    // Governance audit events match GOVERNANCE_EVENT_TYPES count cleanly
    expect(parsed.governanceEventTypes.size).toBe(GOVERNANCE_EVENT_TYPES.length);
    for (const evt of GOVERNANCE_EVENT_TYPES) {
      expect(parsed.governanceEventTypes.has(evt)).toBe(true);
    }

    // WebAuthn kinds (0043)
    expect([...parsed.webauthnKinds].sort()).toEqual([
      "login",
      "operator_step_up",
      "operator_unlock",
      "register",
    ]);

    // Seeded Sentinel rules
    expect(parsed.sentinelRuleKeys.size).toBeGreaterThanOrEqual(7);
    expect(parsed.sentinelRuleKeys.has("auth.credential_stuffing")).toBe(true);
    expect(parsed.sentinelRuleKeys.has("quota.storage_burst")).toBe(true);
  });
});
