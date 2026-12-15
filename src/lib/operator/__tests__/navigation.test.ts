import { describe, expect, it } from "vitest";
import {
  isSentinelRouteActive,
  SENTINEL_NAV_GROUPS,
} from "@/lib/operator/navigation";

describe("Gateward Sentinel navigation model", () => {
  it("groups all 12 operator routes into the 4 Sentinel control domains without duplicates", () => {
    expect(SENTINEL_NAV_GROUPS.map((g) => g.heading)).toEqual([
      "Command & Health",
      "Safety & Threats",
      "Tenants & Resources",
      "Operations & Audit",
    ]);

    const items = SENTINEL_NAV_GROUPS.flatMap((g) => g.items);
    const hrefs = items.map((i) => i.href);

    expect(hrefs).toEqual([
      "/operator",
      "/operator/controls",
      "/operator/email",
      "/operator/feedback",
      "/operator/sandbox",
      "/operator/safety",
      "/operator/users",
      "/operator/codes",
      "/operator/orgs",
      "/operator/resources",
      "/operator/queues",
      "/operator/audit",
    ]);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("matches exact and prefix Sentinel routes without cross-prefix false positives", () => {
    expect(isSentinelRouteActive("/operator", "/operator", true)).toBe(true);
    expect(isSentinelRouteActive("/operator/safety", "/operator", true)).toBe(
      false,
    );

    expect(
      isSentinelRouteActive("/operator/safety", "/operator/safety", false),
    ).toBe(true);
    expect(
      isSentinelRouteActive(
        "/operator/safety/incidents",
        "/operator/safety",
        false,
      ),
    ).toBe(true);
    expect(
      isSentinelRouteActive(
        "/operator/safety-extra",
        "/operator/safety",
        false,
      ),
    ).toBe(false);
  });
});
