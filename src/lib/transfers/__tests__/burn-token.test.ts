import { describe, expect, it } from "vitest";
import { createBurnToken, verifyBurnToken } from "@/lib/transfers/burn-token";

describe("Stateless HMAC burn confirmation tokens", () => {
  const txId = "11111111-2222-4333-8444-555555555555";
  const otherTxId = "22222222-2222-4333-8444-555555555555";
  const secret = "test-burn-hmac-secret-key";

  it("verifies valid tokens and rejects wrong transfer IDs, tampered MACs, and expired tokens", () => {
    const now = 1_795_521_600;
    const token = createBurnToken(txId, {
      nowSec: now,
      ttlSeconds: 3900,
      secret,
    });

    expect(verifyBurnToken(token, txId, { nowSec: now + 60, secret })).toBe(
      true,
    );
    expect(verifyBurnToken(token, txId, { nowSec: now + 3900, secret })).toBe(
      true,
    );

    // Expired
    expect(verifyBurnToken(token, txId, { nowSec: now + 3901, secret })).toBe(
      false,
    );

    // Bound to transferId
    expect(
      verifyBurnToken(token, otherTxId, { nowSec: now + 60, secret }),
    ).toBe(false);

    // Tampered signature
    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -1)}X`;
    expect(verifyBurnToken(tampered, txId, { nowSec: now + 60, secret })).toBe(
      false,
    );

    // Malformed strings
    expect(verifyBurnToken("invalid", txId, { nowSec: now, secret })).toBe(
      false,
    );
  });
});
