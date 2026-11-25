import { describe, expect, it } from "vitest";
import {
  createRoomSessionToken,
  verifyRoomSessionToken,
} from "@/lib/rooms/session-token";

describe("Exchange Room Stateless HMAC Session Tokens", () => {
  const secret = "unit-test-room-token-secret-0123456789";
  const roomA = "11111111-2222-4333-8444-555555555555";
  const roomB = "99999999-2222-4333-8444-555555555555";

  it("mints and verifies tokens bound to roomId and rejects expiry, wrong room, and tampering", () => {
    const now = 1_700_000_000;
    const token = createRoomSessionToken(roomA, {
      nowSec: now,
      ttlSeconds: 1800,
      secret,
    });

    expect(
      verifyRoomSessionToken(token, roomA, { nowSec: now + 60, secret }),
    ).toBe(true);
    expect(
      verifyRoomSessionToken(token, roomB, { nowSec: now + 60, secret }),
    ).toBe(false);
    expect(
      verifyRoomSessionToken(token, roomA, { nowSec: now + 1801, secret }),
    ).toBe(false);

    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    expect(
      verifyRoomSessionToken(tampered, roomA, { nowSec: now + 60, secret }),
    ).toBe(false);
  });
});
