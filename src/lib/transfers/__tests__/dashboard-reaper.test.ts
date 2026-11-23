import { describe, expect, it } from "vitest";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import {
  computeLiveTransferStatus,
  formatRemainingTime,
  matchesStatusFilter,
  transferListQuerySchema,
} from "@/lib/transfers/status";

describe("CRON_SECRET constant-time bearer auth", () => {
  const secret = "super-secret-cron-token-2026";

  it("accepts matching Bearer tokens and rejects invalid headers", () => {
    expect(verifyCronBearerToken(`Bearer ${secret}`, secret)).toBe(true);
    expect(verifyCronBearerToken(`bearer ${secret}`, secret)).toBe(true);

    expect(verifyCronBearerToken(`Bearer wrong-token`, secret)).toBe(false);
    expect(verifyCronBearerToken(`Bearer ${secret}x`, secret)).toBe(false);
    expect(verifyCronBearerToken(`Basic ${secret}`, secret)).toBe(false);
    expect(verifyCronBearerToken(secret, secret)).toBe(false);
    expect(verifyCronBearerToken(null, secret)).toBe(false);
  });

  it("rejects empty or placeholder CRON_SECRET values", () => {
    expect(
      verifyCronBearerToken(
        "Bearer replace-with-32-byte-random-hex",
        "replace-with-32-byte-random-hex",
      ),
    ).toBe(false);
    expect(verifyCronBearerToken("Bearer anything", "")).toBe(false);
  });
});

describe("Live transfer status & filter helpers", () => {
  const now = new Date("2026-11-23T18:00:00.000Z");
  const future = new Date("2026-11-24T18:00:00.000Z");
  const past = new Date("2026-11-23T17:00:00.000Z");

  it("computes active, viewed, expired, burned, and pending states accurately", () => {
    expect(
      computeLiveTransferStatus(
        { status: "active", downloadCount: 0, expiresAt: future },
        now,
      ),
    ).toBe("active");

    expect(
      computeLiveTransferStatus(
        { status: "active", downloadCount: 2, expiresAt: future },
        now,
      ),
    ).toBe("viewed");

    expect(
      computeLiveTransferStatus(
        { status: "active", downloadCount: 0, expiresAt: past },
        now,
      ),
    ).toBe("expired");

    expect(
      computeLiveTransferStatus(
        { status: "burned", downloadCount: 1, expiresAt: future },
        now,
      ),
    ).toBe("burned");

    expect(
      computeLiveTransferStatus(
        { status: "pending", downloadCount: 0, expiresAt: future },
        now,
      ),
    ).toBe("pending");
  });

  it("matches dashboard status filters and validates query params", () => {
    expect(matchesStatusFilter("active", "all")).toBe(true);
    expect(matchesStatusFilter("viewed", "active")).toBe(true);
    expect(matchesStatusFilter("burned", "active")).toBe(false);
    expect(matchesStatusFilter("burned", "burned")).toBe(true);
    expect(matchesStatusFilter("expired", "expired")).toBe(true);

    expect(transferListQuerySchema.parse({})).toEqual({
      status: "all",
      limit: 50,
    });
    expect(
      transferListQuerySchema.safeParse({ status: "invalid" }).success,
    ).toBe(false);

    expect(
      formatRemainingTime("2026-11-23T19:30:00.000Z", now.getTime()),
    ).toBe("1h 30m left");
    expect(
      formatRemainingTime("2026-11-23T17:59:00.000Z", now.getTime()),
    ).toBe("Expired");
  });
});
