import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: queryMock,
}));

import { buildCsvDocument, escapeCsvCell } from "@/lib/operator/csv";
import { getDatabaseMigrationStatus } from "@/lib/operator/migrations-status";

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

  it("reports pending migrations accurately when schema_migrations trails disk", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ version: "0001_init.sql" }],
    });

    const status = await getDatabaseMigrationStatus();
    expect(status.available).toBe(true);
    expect(status.total_files).toBeGreaterThan(0);
    expect(status.pending_files).toContain(
      "0049_sentinel_site_feature_controls.sql",
    );
    expect(status.latest_applied).toBe("0001_init.sql");
  });

  it("fails gracefully when schema_migrations query errors", async () => {
    queryMock.mockRejectedValueOnce(new Error("relation does not exist"));

    const status = await getDatabaseMigrationStatus();
    expect(status.available).toBe(false);
    expect(status.pending_files).toEqual([]);
  });
});
