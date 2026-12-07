import { describe, expect, it } from "vitest";
import {
  FRAGMENT_REDACTION_MARKER,
  parseAbuseTargetInput,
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

  it("strips #fragment decryption keys from scheme-less domain URLs, relative paths, and bare UUID#key strings", () => {
    const fakeKey = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
    const schemeLess = stripFragmentKeysFromText(
      `Look at gateward.dev/d/${validUuid}#${fakeKey} in chat`,
    );
    expect(schemeLess.redactedCount).toBe(1);
    expect(schemeLess.sanitized).toBe(
      `Look at gateward.dev/d/${validUuid}#${FRAGMENT_REDACTION_MARKER} in chat`,
    );

    const relTransfer = stripFragmentKeysFromText(`/d/${validUuid}#${fakeKey}`);
    expect(relTransfer.redactedCount).toBe(1);
    expect(relTransfer.sanitized).toBe(`/d/${validUuid}#${FRAGMENT_REDACTION_MARKER}`);

    const relRoom = stripFragmentKeysFromText(`Open /r/${validUuid}#${fakeKey}`);
    expect(relRoom.redactedCount).toBe(1);
    expect(relRoom.sanitized).toBe(`Open /r/${validUuid}#${FRAGMENT_REDACTION_MARKER}`);

    const bareUuidFrag = stripFragmentKeysFromText(`Target ${validUuid}#${fakeKey}`);
    expect(bareUuidFrag.redactedCount).toBe(1);
    expect(bareUuidFrag.sanitized).toBe(`Target ${validUuid}#${FRAGMENT_REDACTION_MARKER}`);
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

  it("parses Gateward URLs and UUIDs while immediately stripping #fragment keys", () => {
    const transferUrl = `https://gateward.dev/d/${validUuid}#secretMtkKey1234567890abcdef`;
    const parsedTransfer = parseAbuseTargetInput(transferUrl);
    expect(parsedTransfer).toEqual({
      displayValue: `https://gateward.dev/d/${validUuid}`,
      targetKind: "transfer",
      targetId: validUuid,
      fragmentStripped: true,
    });
    expect(parsedTransfer.displayValue).not.toContain("secretMtkKey");

    const dropboxUrl = `https://portal.example.com/u/${validUuid}/?ref=1#secretFrag`;
    const parsedDropbox = parseAbuseTargetInput(dropboxUrl);
    expect(parsedDropbox).toEqual({
      displayValue: `https://portal.example.com/u/${validUuid}/?ref=1`,
      targetKind: "dropbox",
      targetId: validUuid,
      fragmentStripped: true,
    });

    const roomPath = `/r/${validUuid.toUpperCase()}#roomSecretKey987654`;
    const parsedRoom = parseAbuseTargetInput(roomPath);
    expect(parsedRoom).toEqual({
      displayValue: `/r/${validUuid.toUpperCase()}`,
      targetKind: "room",
      targetId: validUuid,
      fragmentStripped: true,
    });

    const bareUuid = parseAbuseTargetInput(`  ${validUuid}  `);
    expect(bareUuid).toEqual({
      displayValue: `  ${validUuid}  `,
      targetKind: null,
      targetId: validUuid,
      fragmentStripped: false,
    });

    const invalid = parseAbuseTargetInput("not-a-valid-link#secret123");
    expect(invalid).toEqual({
      displayValue: "not-a-valid-link",
      targetKind: null,
      targetId: null,
      fragmentStripped: true,
    });
    expect(invalid.displayValue).not.toContain("secret123");
  });
});
