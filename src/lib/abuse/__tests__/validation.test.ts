import { describe, expect, it } from "vitest";
import {
  FRAGMENT_REDACTION_MARKER,
  stripFragmentKeysFromText,
  submitAbuseReportSchema,
  triageAbuseReportSchema,
} from "@/lib/abuse/validation";

describe("Zero-knowledge abuse report validation & fragment stripping (P2-9)", () => {
  const validUuid = "550e8400-e29b-41d4-a716-446655440000";

  it("strips #fragment decryption keys attached to pasted URLs", () => {
    const pasted =
      "Suspicious phishing link: https://gateward.dev/d/550e8400-e29b-41d4-a716-446655440000#secretMtkKey1234567890abcdef please remove";
    const result = stripFragmentKeysFromText(pasted);
    expect(result.redactedCount).toBe(1);
    expect(result.sanitized).toBe(
      `Suspicious phishing link: https://gateward.dev/d/550e8400-e29b-41d4-a716-446655440000#${FRAGMENT_REDACTION_MARKER} please remove`,
    );
    expect(result.sanitized).not.toContain("secretMtkKey1234567890abcdef");
  });

  it("strips any short or malformed URL #fragment as well as standalone #key tokens", () => {
    const pasted =
      "Seen at http://localhost:3000/r/550e8400-e29b-41d4-a716-446655440000#abc and standalone #AnotherSecretKey_1234567890";
    const result = stripFragmentKeysFromText(pasted);
    expect(result.redactedCount).toBe(2);
    expect(result.sanitized).not.toContain("#abc");
    expect(result.sanitized).not.toContain("AnotherSecretKey_1234567890");
    expect(result.sanitized).toContain(`#${FRAGMENT_REDACTION_MARKER}`);
  });

  it("preserves benign issue numbers like #42 while validating submission bounds", () => {
    const parsed = submitAbuseReportSchema.safeParse({
      target_kind: "transfer",
      target_id: validUuid,
      category: "phishing",
      reason:
        "Ticket #42 reported impersonation at https://gateward.dev/d/550e8400-e29b-41d4-a716-446655440000#KeySecret1234567890",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.reason).toContain("#42");
      expect(parsed.data.reason).not.toContain("KeySecret1234567890");
      expect(parsed.data.reason).toContain(`#${FRAGMENT_REDACTION_MARKER}`);
    }
  });

  it("rejects invalid UUIDs, short reasons, and unknown categories", () => {
    expect(
      submitAbuseReportSchema.safeParse({
        target_kind: "transfer",
        target_id: "not-a-uuid",
        category: "phishing",
        reason: "Valid phishing description here.",
      }).success,
    ).toBe(false);

    expect(
      submitAbuseReportSchema.safeParse({
        target_kind: "dropbox",
        target_id: validUuid,
        category: "malware",
        reason: "short",
      }).success,
    ).toBe(false);

    expect(
      submitAbuseReportSchema.safeParse({
        target_kind: "room",
        target_id: validUuid,
        category: "unknown_cat",
        reason: "Sufficiently long safety description.",
      }).success,
    ).toBe(false);
  });

  it("strips fragments from triage resolution notes", () => {
    const parsed = triageAbuseReportSchema.safeParse({
      status: "dismissed",
      resolution_note: "Checked https://gateward.dev/u/550e8400#secretKey1234567890",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.resolution_note).not.toContain("secretKey1234567890");
      expect(parsed.data.resolution_note).toContain(`#${FRAGMENT_REDACTION_MARKER}`);
    }
  });
});
