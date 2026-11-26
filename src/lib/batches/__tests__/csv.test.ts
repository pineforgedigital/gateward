import { describe, expect, it } from "vitest";
import {
  MAX_BULK_RECIPIENTS_HARD_CAP,
  parseRecipientCsv,
} from "../csv";

describe("parseRecipientCsv (Client RFC-4180 CSV parser)", () => {
  it("handles UTF-8 BOM, headers, quoted commas, escaped quotes, and embedded newlines", () => {
    const csv =
      '\uFEFFemail,name,note,pin\n' +
      'Alice@Acme.com,"Chen, Alice","Q4 ""K-1"" packet\nDeliver securely",948271\n' +
      'bob@acme.com,Bob Patel,"Tax return, 2026",';

    const result = parseRecipientCsv(csv, 25);
    expect(result.rowErrors).toHaveLength(0);
    expect(result.duplicateCount).toBe(0);
    expect(result.truncatedCount).toBe(0);
    expect(result.validRows).toHaveLength(2);

    expect(result.validRows[0]).toEqual({
      rowNumber: 2,
      email: "alice@acme.com",
      name: "Chen, Alice",
      note: 'Q4 "K-1" packet\nDeliver securely',
      pin: "948271",
    });

    expect(result.validRows[1]).toEqual({
      rowNumber: 3,
      email: "bob@acme.com",
      name: "Bob Patel",
      note: "Tax return, 2026",
      pin: "",
    });
  });

  it("supports headerless paste and deduplicates case-insensitively", () => {
    const raw = [
      "one@example.com,Client One,Note 1,111222",
      "ONE@example.com,Client Duplicate,Note 2,333444",
      "two@example.com",
    ].join("\n");

    const result = parseRecipientCsv(raw, 25);
    expect(result.validRows).toHaveLength(2);
    expect(result.duplicateCount).toBe(1);
    expect(result.rowErrors).toHaveLength(1);
    expect(result.rowErrors[0]?.message).toContain("Duplicate");
    expect(result.validRows[0]?.email).toBe("one@example.com");
    expect(result.validRows[1]?.email).toBe("two@example.com");
  });

  it("rejects malformed emails, control chars in email, oversized names, and short PINs", () => {
    const raw = [
      "email,name,note,pin",
      "not-an-email,Bad,Note,",
      "ctrl\x07@example.com,Bad Ctrl,Note,",
      `long@example.com,${"A".repeat(121)},Note,`,
      "shortpin@example.com,Pin User,Note,1234",
      "ok@example.com,Good User,Clean Note,654321",
    ].join("\n");

    const result = parseRecipientCsv(raw, 25);
    expect(result.validRows).toHaveLength(1);
    expect(result.validRows[0]?.email).toBe("ok@example.com");
    expect(result.rowErrors).toHaveLength(4);
  });

  it("enforces maxRecipients cap and records truncatedCount", () => {
    const lines = ["email,name"];
    for (let i = 1; i <= 12; i++) {
      lines.push(`user${i}@example.com,Client ${i}`);
    }

    const result = parseRecipientCsv(lines.join("\n"), 5);
    expect(result.validRows).toHaveLength(5);
    expect(result.truncatedCount).toBe(7);

    const hardCapLines: string[] = [];
    for (let i = 1; i <= MAX_BULK_RECIPIENTS_HARD_CAP + 5; i++) {
      hardCapLines.push(`hard${i}@example.com`);
    }
    const capped = parseRecipientCsv(hardCapLines.join("\n"), 999);
    expect(capped.validRows).toHaveLength(MAX_BULK_RECIPIENTS_HARD_CAP);
    expect(capped.truncatedCount).toBe(5);
  });
});
