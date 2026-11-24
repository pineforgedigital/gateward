import { describe, expect, it } from "vitest";
import { CHUNK_SIZE_BYTES, encodeBase64Url, X25519_PUBLIC_KEY_BYTES } from "@/lib/crypto";
import { extractClientIp, hashIp, hashRecipientEmail, verifyRecipientEmailHash } from "@/lib/security/ip-hash";
import { getChunkObjectKey } from "@/lib/storage/s3";
import {
  completeTransferSchema,
  DEFAULT_TTL_SECONDS,
  initTransferSchema,
  MAX_DOWNLOADS_CAP,
  MAX_TTL_SECONDS,
  MIN_TTL_SECONDS,
  normalizeDownloadBudget,
  requestOtpSchema,
  revealTransferSchema,
  sendTransferEmailSchema,
  submitAckSchema,
  transferIdSchema,
  validateAvailableAtWindow,
} from "@/lib/transfers/validation";

describe("Transfer API Zod validation", () => {
  it("applies 24h default TTL and enforces 1h..7d bounds", () => {
    const defaults = initTransferSchema.parse({
      chunk_count: 1,
      total_size_bytes: 128,
    });
    expect(defaults.ttl_seconds).toBe(DEFAULT_TTL_SECONDS);
    expect(defaults.burn_after_view).toBe(false);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 0,
        ttl_seconds: MIN_TTL_SECONDS,
        burn_after_view: true,
      }).success,
    ).toBe(true);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 100,
        ttl_seconds: MAX_TTL_SECONDS,
      }).success,
    ).toBe(true);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 100,
        ttl_seconds: MIN_TTL_SECONDS - 1,
      }).success,
    ).toBe(false);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 100,
        ttl_seconds: MAX_TTL_SECONDS + 1,
      }).success,
    ).toBe(false);
  });

  it("enforces exact chunk_count alignment with total_size_bytes", () => {
    expect(
      initTransferSchema.safeParse({
        chunk_count: 2,
        total_size_bytes: CHUNK_SIZE_BYTES + 1,
      }).success,
    ).toBe(true);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: CHUNK_SIZE_BYTES + 1,
      }).success,
    ).toBe(false);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 2,
        total_size_bytes: 0,
      }).success,
    ).toBe(false);
  });

  it("validates Base64URL encrypted_metadata bounds and UUIDs", () => {
    const validMeta = encodeBase64Url(new Uint8Array(64));
    expect(
      completeTransferSchema.safeParse({ encrypted_metadata: validMeta }).success,
    ).toBe(true);

    const tooShort = encodeBase64Url(new Uint8Array(27));
    expect(
      completeTransferSchema.safeParse({ encrypted_metadata: tooShort }).success,
    ).toBe(false);

    expect(
      completeTransferSchema.safeParse({ encrypted_metadata: "invalid===" })
        .success,
    ).toBe(false);

    expect(
      transferIdSchema.safeParse("550e8400-e29b-41d4-a716-446655440000").success,
    ).toBe(true);
    expect(transferIdSchema.safeParse("not-a-uuid").success).toBe(false);
  });

  it("enforces paired pin_salt and pin_auth_verifier on init and optional verifier on reveal", () => {
    const pinSalt = encodeBase64Url(new Uint8Array(16).fill(1));
    const pinVerifier = encodeBase64Url(new Uint8Array(32).fill(2));

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 128,
        pin_salt: pinSalt,
        pin_auth_verifier: pinVerifier,
      }).success,
    ).toBe(true);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 128,
        pin_salt: pinSalt,
      }).success,
    ).toBe(false);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 128,
        pin_auth_verifier: pinVerifier,
      }).success,
    ).toBe(false);

    expect(revealTransferSchema.parse({})).toEqual({});
    expect(
      revealTransferSchema.safeParse({ pin_auth_verifier: pinVerifier }).success,
    ).toBe(true);
    expect(
      revealTransferSchema.safeParse({
        pin_auth_verifier: encodeBase64Url(new Uint8Array(31)),
      }).success,
    ).toBe(false);
  });

  it("validates split_key_email init, send-email, otp request, and otp_code reveal schemas", () => {
    const share = encodeBase64Url(new Uint8Array(32).fill(7));
    const keyA = encodeBase64Url(new Uint8Array(32).fill(8));

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 64,
        delivery_mode: "split_key_email",
        server_key_share: share,
        recipient_email: "  Client@Example.COM ",
      }).success,
    ).toBe(true);

    // Missing server_key_share or recipient_email fails
    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 64,
        delivery_mode: "split_key_email",
        recipient_email: "client@example.com",
      }).success,
    ).toBe(false);

    // server_key_share disallowed for magic_link
    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 64,
        delivery_mode: "magic_link",
        server_key_share: share,
      }).success,
    ).toBe(false);

    expect(
      sendTransferEmailSchema.safeParse({
        recipient_email: "client@example.com",
        key_a: keyA,
      }).success,
    ).toBe(true);

    expect(
      requestOtpSchema.parse({ email: "  Recipient@Example.ORG " }).email,
    ).toBe("recipient@example.org");

    expect(revealTransferSchema.safeParse({ otp_code: "123456" }).success).toBe(
      true,
    );
    expect(revealTransferSchema.safeParse({ otp_code: "12ab56" }).success).toBe(
      false,
    );
  });

  it("enforces max_downloads 1..25 bounds, available_at windows, and ack submission payloads", () => {
    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 128,
        max_downloads: MAX_DOWNLOADS_CAP,
      }).success,
    ).toBe(true);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 128,
        max_downloads: MAX_DOWNLOADS_CAP + 1,
      }).success,
    ).toBe(false);

    expect(
      initTransferSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 128,
        burn_after_view: true,
        max_downloads: 2,
      }).success,
    ).toBe(false);

    expect(normalizeDownloadBudget(true, undefined)).toEqual({
      burnAfterView: true,
      maxDownloads: 1,
    });
    expect(normalizeDownloadBudget(false, 1)).toEqual({
      burnAfterView: true,
      maxDownloads: 1,
    });
    expect(normalizeDownloadBudget(false, 5)).toEqual({
      burnAfterView: false,
      maxDownloads: 5,
    });

    const nowMs = Date.parse("2026-11-24T12:00:00.000Z");
    expect(
      validateAvailableAtWindow("2026-11-24T12:30:00.000Z", 3600, nowMs).ok,
    ).toBe(true);
    expect(
      validateAvailableAtWindow("2026-11-24T11:59:00.000Z", 3600, nowMs).ok,
    ).toBe(false);
    expect(
      validateAvailableAtWindow("2026-11-24T13:00:00.000Z", 3600, nowMs).ok,
    ).toBe(false);

    expect(
      submitAckSchema.safeParse({
        ack_token: "v1.1795521600.AbCdEfGhIjKlMnOpQr",
        ephemeral_public_key: encodeBase64Url(
          new Uint8Array(X25519_PUBLIC_KEY_BYTES).fill(1),
        ),
        encrypted_ack: encodeBase64Url(new Uint8Array(40).fill(2)),
      }).success,
    ).toBe(true);
  });
});

describe("Salted IP HMAC hashing & S3 key formatting", () => {
  it("scopes recipient email HMAC hashes per transfer UUID", () => {
    const t1 = "11111111-2222-4333-8444-555555555555";
    const t2 = "22222222-2222-4333-8444-555555555555";
    const digest1 = hashRecipientEmail(" Alice@Example.COM ", t1, "pepper");
    const digest2 = hashRecipientEmail("alice@example.com", t2, "pepper");

    expect(digest1).not.toBe(digest2);
    expect(verifyRecipientEmailHash("alice@example.com", t1, digest1, "pepper")).toBe(
      true,
    );
    expect(verifyRecipientEmailHash("alice@example.com", t2, digest1, "pepper")).toBe(
      false,
    );
  });
  it("hashes client IPs with HMAC-SHA-256 and never leaks raw IPs", () => {
    const ip = "203.0.113.42";
    const digestA1 = hashIp(ip, "pepper-one");
    const digestA2 = hashIp(ip, "pepper-one");
    const digestB = hashIp(ip, "pepper-two");

    expect(digestA1).toMatch(/^[0-9a-f]{64}$/);
    expect(digestA1).toBe(digestA2);
    expect(digestA1).not.toBe(digestB);
    expect(digestA1).not.toContain("203.0.113.42");
  });

  it("extracts the first hop from x-forwarded-for or falls back cleanly", () => {
    const forwardedHeaders = new Headers({
      "x-forwarded-for": "198.51.100.7, 10.0.0.1",
      "x-real-ip": "192.0.2.5",
    });
    expect(extractClientIp(forwardedHeaders)).toBe("198.51.100.7");

    const realIpOnly = new Headers({ "x-real-ip": "192.0.2.5" });
    expect(extractClientIp(realIpOnly)).toBe("192.0.2.5");

    expect(extractClientIp(new Headers())).toBe("unknown");
  });

  it("formats deterministic S3 chunk object keys", () => {
    expect(getChunkObjectKey("550e8400-e29b-41d4-a716-446655440000", 0)).toBe(
      "transfers/550e8400-e29b-41d4-a716-446655440000/chunk-0",
    );
    expect(getChunkObjectKey("550e8400-e29b-41d4-a716-446655440000", 4)).toBe(
      "transfers/550e8400-e29b-41d4-a716-446655440000/chunk-4",
    );
  });
});
