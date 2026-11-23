import { describe, expect, it } from "vitest";
import {
  encodeBase64Url,
  WRAPPED_MTK_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import {
  computeLiveDropboxStatus,
  createDropboxSchema,
  DEFAULT_DROPBOX_MAX_SIZE_BYTES,
  DEFAULT_DROPBOX_MAX_SUBMISSIONS,
  dropboxCompleteSchema,
  dropboxInitSchema,
} from "@/lib/dropboxes/validation";
import {
  DEFAULT_TTL_SECONDS,
  MAX_TTL_SECONDS,
} from "@/lib/transfers/validation";

describe("Dropbox validation schemas & status", () => {
  it("applies defaults and 7-day TTL ceiling on dropbox creation", () => {
    const parsed = createDropboxSchema.parse({ title: "Q4 Tax Docs" });
    expect(parsed.title).toBe("Q4 Tax Docs");
    expect(parsed.max_size_bytes).toBe(DEFAULT_DROPBOX_MAX_SIZE_BYTES);
    expect(parsed.max_submissions).toBe(DEFAULT_DROPBOX_MAX_SUBMISSIONS);
    expect(parsed.ttl_seconds).toBe(MAX_TTL_SECONDS);

    expect(
      createDropboxSchema.safeParse({
        title: "Too long TTL",
        ttl_seconds: MAX_TTL_SECONDS + 1,
      }).success,
    ).toBe(false);

    expect(createDropboxSchema.safeParse({ title: "   " }).success).toBe(false);
  });

  it("enforces 24h default and 7d max TTL on inbound dropbox init", () => {
    const initParsed = dropboxInitSchema.parse({
      chunk_count: 1,
      total_size_bytes: 1024,
    });
    expect(initParsed.ttl_seconds).toBe(DEFAULT_TTL_SECONDS);

    expect(
      dropboxInitSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 1024,
        ttl_seconds: MAX_TTL_SECONDS + 1,
      }).success,
    ).toBe(false);

    expect(
      dropboxInitSchema.safeParse({
        chunk_count: 2,
        total_size_bytes: 1024,
      }).success,
    ).toBe(false);
  });

  it("validates dropbox complete payload sizes and live dropbox status", () => {
    const valid = {
      transfer_uuid: "550e8400-e29b-41d4-a716-446655440000",
      ephemeral_public_key: encodeBase64Url(
        new Uint8Array(X25519_PUBLIC_KEY_BYTES).fill(1),
      ),
      wrapped_mtk: encodeBase64Url(new Uint8Array(WRAPPED_MTK_BYTES).fill(2)),
      encrypted_metadata: encodeBase64Url(new Uint8Array(64).fill(3)),
    };
    expect(dropboxCompleteSchema.safeParse(valid).success).toBe(true);

    expect(
      dropboxCompleteSchema.safeParse({
        ...valid,
        wrapped_mtk: encodeBase64Url(new Uint8Array(WRAPPED_MTK_BYTES - 1)),
      }).success,
    ).toBe(false);

    const now = new Date("2026-11-23T18:00:00.000Z");
    expect(
      computeLiveDropboxStatus(
        { status: "active", expiresAt: new Date("2026-11-24T18:00:00.000Z") },
        now,
      ),
    ).toBe("active");
    expect(
      computeLiveDropboxStatus(
        { status: "closed", expiresAt: new Date("2026-11-24T18:00:00.000Z") },
        now,
      ),
    ).toBe("closed");
    expect(
      computeLiveDropboxStatus(
        { status: "active", expiresAt: new Date("2026-11-23T17:00:00.000Z") },
        now,
      ),
    ).toBe("expired");
  });
});
