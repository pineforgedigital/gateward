import { describe, expect, it } from "vitest";
import {
  formatRelativeLastActive,
  formatSessionDeviceLabel,
} from "@/lib/auth/session-display";

describe("Friendly session device & recency formatting", () => {
  it("formats stored user-agent families into readable labels", () => {
    expect(formatSessionDeviceLabel("Chrome / Windows")).toEqual({
      label: "Chrome on Windows",
      deviceKind: "desktop",
    });
    expect(formatSessionDeviceLabel("Safari / iOS")).toEqual({
      label: "Safari on iOS",
      deviceKind: "mobile",
    });
    expect(formatSessionDeviceLabel("CLI / API / Linux")).toEqual({
      label: "CLI / API on Linux",
      deviceKind: "cli",
    });
    expect(formatSessionDeviceLabel("Unknown client")).toEqual({
      label: "Unknown device",
      deviceKind: "unknown",
    });
  });

  it("formats relative last-active timestamps accurately", () => {
    const now = Date.parse("2026-11-26T12:00:00.000Z");
    expect(formatRelativeLastActive("2026-11-26T11:59:35.000Z", now)).toBe(
      "Active now",
    );
    expect(formatRelativeLastActive("2026-11-26T11:45:00.000Z", now)).toBe(
      "15m ago",
    );
    expect(formatRelativeLastActive("2026-11-26T09:00:00.000Z", now)).toBe(
      "3h ago",
    );
    expect(formatRelativeLastActive("2026-11-24T12:00:00.000Z", now)).toBe(
      "2d ago",
    );
  });
});
