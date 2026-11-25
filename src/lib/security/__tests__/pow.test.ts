import { describe, expect, it, vi } from "vitest";
import {
  countLeadingZeroBits,
  enforcePow,
  issuePowChallenge,
  POW_CHALLENGE_HEADER,
  POW_NONCE_HEADER,
  resolvePowDifficultyBits,
  solvePowChallenge,
  verifyPowSolution,
} from "@/lib/security/pow";

describe("Zero-CAPTCHA Web Crypto SHA-256 Proof-of-Work", () => {
  const testSecret = "unit-test-pow-secret-0123456789abcdef";

  it("counts leading zero bits accurately across byte boundaries", () => {
    expect(countLeadingZeroBits(new Uint8Array([0x00, 0x00, 0xff]))).toBe(16);
    expect(countLeadingZeroBits(new Uint8Array([0x00, 0x0f, 0xff]))).toBe(12);
    expect(countLeadingZeroBits(new Uint8Array([0x80]))).toBe(0);
    expect(countLeadingZeroBits(new Uint8Array([0x40]))).toBe(1);
    expect(countLeadingZeroBits(new Uint8Array([0x01]))).toBe(7);
  });

  it("resolves difficulty bits safely from env with bounded clamping", () => {
    expect(resolvePowDifficultyBits({ NODE_ENV: "production" })).toBe(16);
    expect(resolvePowDifficultyBits({ NODE_ENV: "development" })).toBe(12);
    expect(
      resolvePowDifficultyBits({ NODE_ENV: "production", POW_DIFFICULTY_BITS: "0" }),
    ).toBe(0);
    expect(
      resolvePowDifficultyBits({ NODE_ENV: "production", POW_DIFFICULTY_BITS: "99" }),
    ).toBe(24);
  });

  it("issues, solves, and verifies HMAC-signed challenges and rejects tampering/mismatch/expiry", async () => {
    const now = 1_700_000_000_000;
    const issued = await issuePowChallenge("dropbox_init", {
      difficultyBits: 8,
      nowMs: now,
      ttlMs: 60_000,
      secret: testSecret,
    });
    expect(issued.difficulty_bits).toBe(8);
    expect(issued.purpose).toBe("dropbox_init");

    const nonce = await solvePowChallenge(issued.challenge, issued.difficulty_bits);
    const verified = await verifyPowSolution({
      challenge: issued.challenge,
      nonce,
      expectedPurpose: "dropbox_init",
      minDifficultyBits: 8,
      nowMs: now + 5_000,
      secret: testSecret,
    });
    expect(verified.ok).toBe(true);

    // Wrong endpoint purpose
    const wrongPurpose = await verifyPowSolution({
      challenge: issued.challenge,
      nonce,
      expectedPurpose: "auth_signup",
      minDifficultyBits: 8,
      nowMs: now + 5_000,
      secret: testSecret,
    });
    expect(wrongPurpose.ok).toBe(false);
    if (!wrongPurpose.ok) expect(wrongPurpose.code).toBe("POW_INVALID");

    // Expired challenge
    const expired = await verifyPowSolution({
      challenge: issued.challenge,
      nonce,
      expectedPurpose: "dropbox_init",
      minDifficultyBits: 8,
      nowMs: now + 61_000,
      secret: testSecret,
    });
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.code).toBe("POW_EXPIRED");

    // Tampered payload
    const [payloadB64, sigB64] = issued.challenge.split(".");
    const tampered = `${payloadB64}A.${sigB64}`;
    const tamperedRes = await verifyPowSolution({
      challenge: tampered,
      nonce,
      expectedPurpose: "dropbox_init",
      minDifficultyBits: 8,
      nowMs: now + 1_000,
      secret: testSecret,
    });
    expect(tamperedRes.ok).toBe(false);

    // Difficulty downgrade check
    const downgraded = await verifyPowSolution({
      challenge: issued.challenge,
      nonce,
      expectedPurpose: "dropbox_init",
      minDifficultyBits: 12,
      nowMs: now + 1_000,
      secret: testSecret,
    });
    expect(downgraded.ok).toBe(false);
  });

  it("enforces single-use replay protection via consumeNonceFn and skips when disabled", async () => {
    const bypass = await enforcePow(new Request("https://gateward.dev/api/auth/signup"), "auth_signup", {
      difficultyBits: 0,
    });
    expect(bypass).toBeNull();

    const missingRes = await enforcePow(
      new Request("https://gateward.dev/api/auth/signup"),
      "auth_signup",
      { difficultyBits: 8, secret: testSecret },
    );
    expect(missingRes?.status).toBe(403);
    expect(await missingRes?.json()).toMatchObject({ code: "POW_REQUIRED" });

    const issued = await issuePowChallenge("auth_signup", {
      difficultyBits: 8,
      secret: testSecret,
    });
    const nonce = await solvePowChallenge(issued.challenge, 8);
    const seen = new Set<string>();
    const consumeNonceFn = vi.fn(async (n: string) => {
      if (seen.has(n)) return false;
      seen.add(n);
      return true;
    });

    const firstReq = new Request("https://gateward.dev/api/auth/signup", {
      headers: {
        [POW_CHALLENGE_HEADER]: issued.challenge,
        [POW_NONCE_HEADER]: nonce,
      },
    });
    const firstResult = await enforcePow(firstReq, "auth_signup", {
      difficultyBits: 8,
      secret: testSecret,
      consumeNonceFn,
    });
    expect(firstResult).toBeNull();
    expect(consumeNonceFn).toHaveBeenCalledTimes(1);

    const replayReq = new Request("https://gateward.dev/api/auth/signup", {
      headers: {
        [POW_CHALLENGE_HEADER]: issued.challenge,
        [POW_NONCE_HEADER]: nonce,
      },
    });
    const replayResult = await enforcePow(replayReq, "auth_signup", {
      difficultyBits: 8,
      secret: testSecret,
      consumeNonceFn,
    });
    expect(replayResult?.status).toBe(403);
    expect(await replayResult?.json()).toMatchObject({ code: "POW_REPLAYED" });
  });
});
