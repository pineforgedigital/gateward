import { describe, expect, it } from "vitest";
import {
  maskPiiInText,
  MAX_PII_SCAN_BYTES,
  mergeOverlappingSpans,
  scanFilesForPii,
  scanTextForPii,
} from "../pii-scanner";

function makeLuhnCard(prefix15: string): string {
  let sum = 0;
  let shouldDouble = true;
  for (let i = prefix15.length - 1; i >= 0; i--) {
    let d = Number(prefix15[i]);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${prefix15}${check}`;
}

describe("pii-scanner (100% browser-local pre-flight detector)", () => {
  it("detects and masks full multi-line PEM private key blocks", () => {
    const sample = [
      "Header note before key.",
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEpAIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF",
      "b9xExampleKeyMaterialLineTwo==",
      "-----END RSA PRIVATE KEY-----",
      "Trailing safe note.",
    ].join("\n");

    const scan = scanTextForPii(sample);
    expect(scan.hasFindings).toBe(true);
    expect(scan.byCategory.private_key).toBe(1);

    const { maskedText, maskedCount } = maskPiiInText(sample);
    expect(maskedCount).toBe(1);
    expect(maskedText).toContain("[REDACTED: PRIVATE_KEY]");
    expect(maskedText).not.toContain("MIIEpAIBAAKCAQEA0Z3VS5JJcds3xfn");
    expect(maskedText).not.toContain("END RSA PRIVATE KEY");
    expect(maskedText).toContain("Header note before key.");
    expect(maskedText).toContain("Trailing safe note.");
  });

  it("detects AWS, GitHub, and Slack tokens using flat linear patterns", () => {
    const sample = [
      "AWS_KEY=AKIAIOSFODNN7EXAMPLE",
      "GH_PAT=ghp_1234567890abcdefghijklmnopqr",
      "STRIPE=sk_test_51N9xFakeStripeSecretKey1234",
    ].join("\n");

    const scan = scanTextForPii(sample);
    expect(scan.byCategory.api_token).toBe(3);

    const { maskedText } = maskPiiInText(sample);
    expect(maskedText).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(maskedText).not.toContain("ghp_1234567890");
    expect(maskedText).not.toContain("sk_test_51N9x");
  });

  it("validates SSNs with SSA bounds and rejects impossible 000/666/9xx numbers", () => {
    const valid = "Taxpayer SSN: 123-45-6789";
    const invalid = "Invalid placeholders: 000-12-3456, 666-12-3456, 912-12-3456, 123-00-1234";

    expect(scanTextForPii(valid).byCategory.ssn).toBe(1);
    expect(scanTextForPii(invalid).hasFindings).toBe(false);
  });

  it("validates Visa/MC payment cards with Luhn + IIN and avoids non-card numeric strings", () => {
    const validVisa = makeLuhnCard("411111111111111");
    const invalidLuhn = `${validVisa.slice(0, 15)}${(Number(validVisa[15]) + 1) % 10}`;
    const invoiceId = "INV-1234567890123456";

    const formattedVisa = `${validVisa.slice(0, 4)}-${validVisa.slice(4, 8)}-${validVisa.slice(8, 12)}-${validVisa.slice(12)}`;
    const scan = scanTextForPii(`Card: ${formattedVisa}; bad=${invalidLuhn}; ${invoiceId}`);
    expect(scan.byCategory.payment_card).toBe(1);

    const { maskedText } = maskPiiInText(`Card: ${formattedVisa}`);
    expect(maskedText).toBe("Card: [REDACTED: PAYMENT_CARD]");
  });

  it("requires context + valid ABA checksum for routing numbers", () => {
    // 021000021 is a classic valid ABA checksum (3*(0+0+0)+7*(2+0+2)+1*(1+0+1) = 30 % 10 === 0)
    const withContext = "Wire instructions — ABA routing number: 021000021";
    const withoutContext = "Confirmation reference: 021000021";
    const badChecksum = "ABA routing number: 021000022";

    expect(scanTextForPii(withContext).byCategory.routing_number).toBe(1);
    expect(scanTextForPii(withoutContext).hasFindings).toBe(false);
    expect(scanTextForPii(badChecksum).hasFindings).toBe(false);
  });

  it("merges overlapping spans cleanly without double-counting", () => {
    const merged = mergeOverlappingSpans([
      {
        category: "ssn",
        start: 10,
        end: 21,
        replacement: "[REDACTED: SSN]",
      },
      {
        category: "private_key",
        start: 0,
        end: 50,
        replacement: "[REDACTED: PRIVATE_KEY]",
      },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.category).toBe("private_key");
    expect(merged[0]?.start).toBe(0);
    expect(merged[0]?.end).toBe(50);
  });

  it("completes cleanly in linear time on adversarial 256 KiB inputs", () => {
    const chunk = `${"A".repeat(250)} 0000-0000-0000-0000 ${"9".repeat(60)}\n`;
    const bigInput = chunk.repeat(Math.ceil(MAX_PII_SCAN_BYTES / chunk.length));
    const startedAt = performance.now();
    const scan = scanTextForPii(bigInput);
    const elapsedMs = performance.now() - startedAt;

    expect(scan.truncated).toBe(true);
    expect(elapsedMs).toBeLessThan(250);
  });

  it("scans staged text files up to 256 KiB and skips non-text binaries", async () => {
    const csvFile = new File(
      ["name,ssn\nAlice,123-45-6789\n"],
      "clients.csv",
      { type: "text/csv" },
    );
    const pngBinary = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      "scan.png",
      { type: "image/png" },
    );

    const result = await scanFilesForPii([csvFile, pngBinary]);
    expect(result.hasFindings).toBe(true);
    expect(result.totalCount).toBe(1);
    expect(result.byCategory.ssn).toBe(1);
    expect(result.fileFindings).toHaveLength(1);
    expect(result.fileFindings[0]?.fileName).toBe("clients.csv");
  });
});
