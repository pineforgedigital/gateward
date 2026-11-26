import { describe, expect, it } from "vitest";
import {
  EMAIL_CHANGE_TTL_MINUTES,
  generateOpaqueToken,
  hashEmailForRateLimit,
  hashOpaqueToken,
  isTokenUsable,
  PASSWORD_RESET_TTL_MINUTES,
} from "@/lib/auth/tokens";

describe("Single-use lifecycle tokens", () => {
  it("generates unique 256-bit Base64URL tokens and deterministic SHA-256 hashes", () => {
    expect(PASSWORD_RESET_TTL_MINUTES).toBe(30);
    expect(EMAIL_CHANGE_TTL_MINUTES).toBe(30);

    const t1 = generateOpaqueToken();
    const t2 = generateOpaqueToken();
    expect(t1).not.toBe(t2);
    expect(t1).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const h1a = hashOpaqueToken(t1);
    const h1b = hashOpaqueToken(t1);
    const h2 = hashOpaqueToken(t2);
    expect(h1a).toBe(h1b);
    expect(h1a).toMatch(/^[0-9a-f]{64}$/);
    expect(h1a).not.toBe(h2);
  });

  it("normalizes email rate-limit hashes deterministically", () => {
    expect(hashEmailForRateLimit(" Alice@Example.COM ")).toBe(
      hashEmailForRateLimit("alice@example.com"),
    );
  });

  it("validates expiration and single-use consumed status", () => {
    const now = Date.parse("2026-11-26T00:00:00.000Z");
    expect(
      isTokenUsable(
        {
          expiresAt: new Date(now + 60_000),
          consumedAt: null,
        },
        now,
      ),
    ).toBe(true);

    expect(
      isTokenUsable(
        {
          expiresAt: new Date(now - 1000),
          consumedAt: null,
        },
        now,
      ),
    ).toBe(false);

    expect(
      isTokenUsable(
        {
          expiresAt: new Date(now + 60_000),
          consumedAt: new Date(now - 5000),
        },
        now,
      ),
    ).toBe(false);
  });
});
