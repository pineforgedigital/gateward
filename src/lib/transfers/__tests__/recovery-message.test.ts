import { describe, expect, it } from "vitest";
import { buildRequestNewLinkMessage } from "@/lib/transfers/recovery-message";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";

describe("Zero-Knowledge Recipient Recovery Message Builder", () => {
  it("formats transfer missing-key and unavailable messages with safe UUID only", () => {
    const missing = buildRequestNewLinkMessage({
      kind: "transfer",
      resourceId: VALID_UUID,
      reason: "missing_key",
    });
    expect(missing).toContain(`Transfer ID: ${VALID_UUID}`);
    expect(missing).toContain("#");
    expect(missing).toContain("resend the full link");

    const unavailable = buildRequestNewLinkMessage({
      kind: "transfer",
      resourceId: VALID_UUID,
      reason: "unavailable",
    });
    expect(unavailable).toContain(`Transfer ID: ${VALID_UUID}`);
    expect(unavailable).toContain("no longer available");
    expect(unavailable).toContain("fresh link");
  });

  it("formats dropbox and room messages and strips malformed resource IDs", () => {
    const dropbox = buildRequestNewLinkMessage({
      kind: "dropbox",
      resourceId: "not-a-uuid#secretFragment",
      reason: "unavailable",
    });
    expect(dropbox).toContain("upload portal");
    expect(dropbox).not.toContain("secretFragment");
    expect(dropbox).not.toContain("not-a-uuid");

    const roomMissing = buildRequestNewLinkMessage({
      kind: "room",
      resourceId: VALID_UUID,
      reason: "missing_key",
    });
    expect(roomMissing).toContain(`Room ID: ${VALID_UUID}`);
    expect(roomMissing).toContain("exchange room link");
  });
});
