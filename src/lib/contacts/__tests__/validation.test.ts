import { describe, expect, it } from "vitest";
import {
  contactDropCompleteSchema,
  contactDropInitSchema,
  contactRequestSchema,
  formatKeyFingerprint,
  MAX_CONTACT_DROP_SIZE_BYTES,
  verifyContactSchema,
} from "@/lib/contacts/validation";
import { encodeBase64Url } from "@/lib/crypto";

const SAMPLE_UUID = "11111111-2222-4333-8444-555555555555";

describe("contacts validation schemas & helpers", () => {
  it("normalizes and validates contact request emails", () => {
    const parsed = contactRequestSchema.parse({
      email: "  Alice.Example@Gateward.Dev ",
    });
    expect(parsed.email).toBe("alice.example@gateward.dev");

    expect(() =>
      contactRequestSchema.parse({ email: "not-an-email" }),
    ).toThrow();
  });

  it("validates verifyContactSchema defaults and explicit values", () => {
    expect(verifyContactSchema.parse(undefined)).toEqual({ verified: true });
    expect(verifyContactSchema.parse({})).toEqual({ verified: true });
    expect(verifyContactSchema.parse({ verified: false })).toEqual({
      verified: false,
    });
  });

  it("validates contactDropInitSchema defaults, chunk counts, and 7-day ceiling", () => {
    const parsed = contactDropInitSchema.parse({
      recipient_id: SAMPLE_UUID,
      chunk_count: 1,
      total_size_bytes: 128,
    });
    expect(parsed.ttl_seconds).toBe(86400);
    expect(parsed.burn_after_view).toBe(false);

    expect(
      contactDropInitSchema.safeParse({
        recipient_id: SAMPLE_UUID,
        chunk_count: 2,
        total_size_bytes: 5 * 1024 * 1024 + 1,
        ttl_seconds: 604800,
        burn_after_view: true,
      }).success,
    ).toBe(true);

    // Mismatched chunk count
    expect(
      contactDropInitSchema.safeParse({
        recipient_id: SAMPLE_UUID,
        chunk_count: 3,
        total_size_bytes: 128,
      }).success,
    ).toBe(false);

    // TTL outside [1h, 30d]
    expect(
      contactDropInitSchema.safeParse({
        recipient_id: SAMPLE_UUID,
        chunk_count: 1,
        total_size_bytes: 128,
        ttl_seconds: 2_592_001,
      }).success,
    ).toBe(false);
    expect(
      contactDropInitSchema.safeParse({
        recipient_id: SAMPLE_UUID,
        chunk_count: 1,
        total_size_bytes: 128,
        ttl_seconds: 3599,
      }).success,
    ).toBe(false);

    // Oversized payload
    expect(
      contactDropInitSchema.safeParse({
        recipient_id: SAMPLE_UUID,
        chunk_count: 1025,
        total_size_bytes: MAX_CONTACT_DROP_SIZE_BYTES + 1,
      }).success,
    ).toBe(false);

    // Invalid recipient UUID
    expect(
      contactDropInitSchema.safeParse({
        recipient_id: "invalid-uuid",
        chunk_count: 1,
        total_size_bytes: 128,
      }).success,
    ).toBe(false);
  });

  it("validates contactDropCompleteSchema exact Base64URL byte lengths", () => {
    const valid = {
      ephemeral_public_key: encodeBase64Url(new Uint8Array(32).fill(1)),
      wrapped_mtk: encodeBase64Url(new Uint8Array(60).fill(2)),
      encrypted_metadata: encodeBase64Url(new Uint8Array(40).fill(3)),
    };

    expect(contactDropCompleteSchema.safeParse(valid).success).toBe(true);

    expect(
      contactDropCompleteSchema.safeParse({
        ...valid,
        ephemeral_public_key: encodeBase64Url(new Uint8Array(31).fill(1)),
      }).success,
    ).toBe(false);

    expect(
      contactDropCompleteSchema.safeParse({
        ...valid,
        wrapped_mtk: encodeBase64Url(new Uint8Array(59).fill(2)),
      }).success,
    ).toBe(false);

    expect(
      contactDropCompleteSchema.safeParse({
        ...valid,
        encrypted_metadata: `${valid.encrypted_metadata}=`,
      }).success,
    ).toBe(false);
  });

  it("formats 64-character SHA-256 hex digests into 16 uppercase 4-char blocks", () => {
    const hex =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    expect(formatKeyFingerprint(hex)).toBe(
      "0123 4567 89AB CDEF 0123 4567 89AB CDEF 0123 4567 89AB CDEF 0123 4567 89AB CDEF",
    );

    expect(() => formatKeyFingerprint("abcd")).toThrow();
    expect(() => formatKeyFingerprint("g".repeat(64))).toThrow();
  });
});
