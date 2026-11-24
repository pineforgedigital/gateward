import { describe, expect, it } from "vitest";
import { createAckToken, verifyAckToken } from "@/lib/transfers/ack-token";

describe("Stateless HMAC acknowledgement tokens", () => {
  const txId = "11111111-2222-4333-8444-555555555555";
  const otherTxId = "22222222-2222-4333-8444-555555555555";
  const secret = "test-ack-hmac-secret-key";

  it("verifies valid tokens and rejects wrong transfer IDs, tampered MACs, and expired tokens", () => {
    const now = 1_795_521_600;
    const token = createAckToken(txId, {
      nowSec: now,
      ttlSeconds: 900,
      secret,
    });

    expect(verifyAckToken(token, txId, { nowSec: now + 60, secret })).toBe(true);
    expect(verifyAckToken(token, txId, { nowSec: now + 900, secret })).toBe(
      true,
    );

    // Expired
    expect(verifyAckToken(token, txId, { nowSec: now + 901, secret })).toBe(
      false,
    );

    // Bound to transferId
    expect(verifyAckToken(token, otherTxId, { nowSec: now + 60, secret })).toBe(
      false,
    );

    // Tampered signature
    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -1)}X`;
    expect(verifyAckToken(tampered, txId, { nowSec: now + 60, secret })).toBe(
      false,
    );

    // Malformed strings
    expect(verifyAckToken("invalid", txId, { nowSec: now, secret })).toBe(
      false,
    );
  });
});
