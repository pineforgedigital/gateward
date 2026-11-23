import { describe, expect, it } from "vitest";
import {
  evaluateSlidingWindow,
  RATE_LIMITS,
  rateLimitExceededResponse,
} from "@/lib/security/rate-limit";

describe("sliding-window rate limiting", () => {
  it("matches documented docs/05-DATABASE-API.md section 3 quotas", () => {
    expect(RATE_LIMITS.reveal).toEqual({
      prefix: "reveal",
      maxRequests: 10,
      windowSeconds: 60,
    });
    expect(RATE_LIMITS.transferInit).toEqual({
      prefix: "transfer_init",
      maxRequests: 30,
      windowSeconds: 3600,
    });
    expect(RATE_LIMITS.dropboxInit).toEqual({
      prefix: "dropbox_init",
      maxRequests: 10,
      windowSeconds: 3600,
    });
    expect(RATE_LIMITS.auth).toEqual({
      prefix: "auth",
      maxRequests: 10,
      windowSeconds: 900,
    });
  });

  it("allows requests below maxRequests and rejects at exact threshold with exact Retry-After", () => {
    const now = 1_700_000_050_000;

    const first = evaluateSlidingWindow({
      hitCount: 0,
      oldestHitMs: null,
      nowMs: now,
      maxRequests: 10,
      windowSeconds: 60,
    });
    expect(first).toEqual({
      allowed: true,
      limit: 10,
      remaining: 9,
      retryAfterSeconds: 0,
    });

    const tenth = evaluateSlidingWindow({
      hitCount: 9,
      oldestHitMs: now - 25_000,
      nowMs: now,
      maxRequests: 10,
      windowSeconds: 60,
    });
    expect(tenth).toEqual({
      allowed: true,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 0,
    });

    const eleventh = evaluateSlidingWindow({
      hitCount: 10,
      oldestHitMs: now - 25_000,
      nowMs: now,
      maxRequests: 10,
      windowSeconds: 60,
    });
    expect(eleventh).toEqual({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 35,
    });

    const floorClamp = evaluateSlidingWindow({
      hitCount: 10,
      oldestHitMs: now - 60_500,
      nowMs: now,
      maxRequests: 10,
      windowSeconds: 60,
    });
    expect(floorClamp.allowed).toBe(false);
    expect(floorClamp.retryAfterSeconds).toBe(1);
  });

  it("builds 429 response with Retry-After and Cache-Control: no-store", async () => {
    const res = rateLimitExceededResponse(42);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const json = (await res.json()) as {
      error: string;
      retry_after_seconds: number;
    };
    expect(json.retry_after_seconds).toBe(42);
  });
});
