import { describe, expect, it } from "vitest";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import { formatShortTimestamp } from "@/lib/operator/format";
import { isMaintenanceExemptPath } from "@/lib/operator/settings";
import {
  operatorAuditQuerySchema,
  operatorDeleteUserSchema,
  operatorPlanOverrideSchema,
  operatorSuspendUserSchema,
  operatorUsersQuerySchema,
  updateSystemSettingsSchema,
} from "@/lib/operator/validation";

describe("resolveEffectivePlanTier", () => {
  it("returns normalized base plan when override is absent", () => {
    expect(resolveEffectivePlanTier("free", null, null)).toBe("free");
    expect(resolveEffectivePlanTier("pro", undefined, undefined)).toBe("pro");
    expect(resolveEffectivePlanTier("team", null, null)).toBe("team");
    expect(resolveEffectivePlanTier("invalid-tier", null, null)).toBe("free");
  });

  it("applies an active override without expiration or with future expiration", () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const future = new Date(now + 60_000).toISOString();

    expect(resolveEffectivePlanTier("free", "pro", null, now)).toBe("pro");
    expect(resolveEffectivePlanTier("free", "team", future, now)).toBe("team");
    expect(resolveEffectivePlanTier("team", "free", future, now)).toBe("free");
  });

  it("falls back to base plan once override has expired", () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const past = new Date(now - 1_000).toISOString();
    const equal = new Date(now).toISOString();

    expect(resolveEffectivePlanTier("free", "team", past, now)).toBe("free");
    expect(resolveEffectivePlanTier("pro", "team", equal, now)).toBe("pro");
  });

  it("ignores invalid override tiers or unparseable dates", () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    expect(resolveEffectivePlanTier("pro", "enterprise", null, now)).toBe(
      "pro",
    );
    expect(resolveEffectivePlanTier("free", "pro", "not-a-date", now)).toBe(
      "free",
    );
  });
});

describe("isMaintenanceExemptPath", () => {
  it("keeps health, billing webhooks, static, auth, and operator routes exempt", () => {
    expect(isMaintenanceExemptPath("/api/health")).toBe(true);
    expect(isMaintenanceExemptPath("/api/billing/webhook")).toBe(true);
    expect(isMaintenanceExemptPath("/_next/static/chunk.js")).toBe(true);
    expect(isMaintenanceExemptPath("/login")).toBe(true);
    expect(isMaintenanceExemptPath("/recovery")).toBe(true);
    expect(isMaintenanceExemptPath("/reset-password")).toBe(true);
    expect(isMaintenanceExemptPath("/operator")).toBe(true);
    expect(isMaintenanceExemptPath("/operator/users")).toBe(true);
    expect(isMaintenanceExemptPath("/api/operator/settings")).toBe(true);
    expect(isMaintenanceExemptPath("/api/auth/login")).toBe(true);
    expect(isMaintenanceExemptPath("/api/auth/logout")).toBe(true);
    expect(isMaintenanceExemptPath("/api/auth/passkeys/login/verify")).toBe(
      true,
    );
  });

  it("gates public pages, workspace routes, and normal APIs", () => {
    expect(isMaintenanceExemptPath("/")).toBe(false);
    expect(isMaintenanceExemptPath("/app")).toBe(false);
    expect(isMaintenanceExemptPath("/d/abc")).toBe(false);
    expect(isMaintenanceExemptPath("/u/abc")).toBe(false);
    expect(isMaintenanceExemptPath("/r/abc")).toBe(false);
    expect(isMaintenanceExemptPath("/api/transfers/init")).toBe(false);
    expect(isMaintenanceExemptPath("/api/dropboxes/abc/init")).toBe(false);
    expect(isMaintenanceExemptPath("/api/auth/signup")).toBe(false);
  });
});

describe("operator validation schemas", () => {
  it("strips #fragment secrets from operator notes, banners, and reasons", () => {
    const settingsRes = updateSystemSettingsSchema.parse({
      announcement_banner: "Notice: check https://gateward.dev/d/123#secretKeyXYZ987",
      announcement_level: "warning",
    });
    expect(settingsRes.announcement_banner).toContain("#[fragment-redacted]");
    expect(settingsRes.announcement_banner).not.toContain("secretKeyXYZ987");

    const suspendRes = operatorSuspendUserSchema.parse({
      reason: "Reported link https://gateward.dev/d/abc#myPrivateKey123",
    });
    expect(suspendRes.reason).toContain("#[fragment-redacted]");
    expect(suspendRes.reason).not.toContain("myPrivateKey123");

    const overrideRes = operatorPlanOverrideSchema.parse({
      tier: "pro",
      expires_at: "2027-01-01T00:00:00Z",
      note: "Comp https://gateward.dev/r/room#secret999",
    });
    expect(overrideRes.note).toContain("#[fragment-redacted]");
    expect(overrideRes.note).not.toContain("secret999");

    const deleteRes = operatorDeleteUserSchema.parse({
      confirmEmail: "User@Example.COM",
      reason: "Abuse confirmed https://gateward.dev/d/1#fragSecret",
    });
    expect(deleteRes.confirmEmail).toBe("user@example.com");
    expect(deleteRes.reason).not.toContain("fragSecret");
  });

  it("validates query filters cleanly", () => {
    const usersQuery = operatorUsersQuerySchema.parse({});
    expect(usersQuery).toEqual({
      q: "",
      plan: "all",
      status: "all",
      tag: "all",
      sort: "newest",
      exclude_operators: false,
      limit: 25,
      offset: 0,
    });

    const filteredUsersQuery = operatorUsersQuerySchema.parse({
      tag: "beta_feedback",
      sort: "most_feedback",
      exclude_operators: "true",
    });
    expect(filteredUsersQuery.tag).toBe("beta_feedback");
    expect(filteredUsersQuery.sort).toBe("most_feedback");
    expect(filteredUsersQuery.exclude_operators).toBe(true);

    expect(() => operatorUsersQuerySchema.parse({ tag: "unknown" })).toThrow();
    expect(() => operatorUsersQuerySchema.parse({ sort: "random" })).toThrow();

    const auditQuery = operatorAuditQuerySchema.parse({
      event_type: "operator.user_suspended",
      limit: "20",
      offset: "10",
    });
    expect(auditQuery).toEqual({
      event_type: "operator.user_suspended",
      limit: 20,
      offset: 10,
    });

    expect(() =>
      operatorAuditQuerySchema.parse({ event_type: "member.invited" }),
    ).toThrow();
  });
});

describe("formatShortTimestamp", () => {
  it("formats valid ISO timestamps deterministically in UTC", () => {
    expect(formatShortTimestamp("2026-12-02T04:15:30.000Z")).toBe(
      "Dec 2, 2026, 04:15 UTC",
    );
    expect(formatShortTimestamp("2026-01-09T00:05:00+02:00")).toBe(
      "Jan 8, 2026, 22:05 UTC",
    );
  });

  it("handles null and invalid strings cleanly", () => {
    expect(formatShortTimestamp(null)).toBe("—");
    expect(formatShortTimestamp("not-a-timestamp")).toBe("not-a-timestamp");
  });
});
