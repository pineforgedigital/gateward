import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: queryMock,
}));

import { buildCsvDocument, escapeCsvCell } from "@/lib/operator/csv";
import {
  ALL_SCHEMA_CHECK_COLUMNS,
  getDatabaseMigrationStatus,
} from "@/lib/operator/migrations-status";

describe("Sentinel CSV export escaping", () => {
  it("neutralizes spreadsheet formula injection and quotes special chars", () => {
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell("+1234")).toBe("'+1234");
    expect(escapeCsvCell("-42")).toBe("'-42");
    expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvCell('hello "world", test')).toBe('"hello ""world"", test"');
    expect(escapeCsvCell(null)).toBe("");

    const doc = buildCsvDocument(["email", "note"], [["a@example.com", "=1+1"]]);
    expect(doc).toBe("email,note\r\na@example.com,'=1+1\r\n");
  });
});

describe("Sentinel database migration status", () => {
  beforeEach(() => {
    queryMock.mockReset();
    process.env.DATABASE_URL = "postgres://local/test";
  });

  it("reports schema verified when all milestone columns exist in information_schema", async () => {
    queryMock.mockResolvedValueOnce({
      rows: ALL_SCHEMA_CHECK_COLUMNS.map(([table_name, column_name]) => ({
        table_name,
        column_name,
      })),
    });

    const status = await getDatabaseMigrationStatus();
    expect(status.available).toBe(true);
    expect(status.pending_files).toEqual([]);
    expect(status.applied_count).toBe(status.total_files);
    expect(status.latest_applied).toBe(
      "0049_sentinel_site_feature_controls.sql",
    );
  });

  it("reports pending migrations when 0048 or 0049 columns are missing", async () => {
    queryMock.mockResolvedValueOnce({
      rows: ALL_SCHEMA_CHECK_COLUMNS.filter(
        ([table, column]) =>
          !(
            (table === "users" && column === "signed_up_during_beta") ||
            (table === "system_settings" && column === "beta_feedback_enabled")
          ),
      ).map(([table_name, column_name]) => ({
        table_name,
        column_name,
      })),
    });

    const status = await getDatabaseMigrationStatus();
    expect(status.available).toBe(true);
    expect(status.pending_files).toEqual([
      "0048_beta_tags_and_pricing_controls.sql",
      "0049_sentinel_site_feature_controls.sql",
    ]);
    expect(status.applied_count).toBe(status.total_files - 2);
  });

  it("fails gracefully when information_schema query errors", async () => {
    queryMock.mockRejectedValueOnce(new Error("connection lost"));

    const status = await getDatabaseMigrationStatus();
    expect(status.available).toBe(false);
    expect(status.pending_files).toEqual([]);
  });
});
