import { describe, expect, it } from "vitest";
import {
  checkOrgCreateEntitlement,
  checkOrgSeatEntitlement,
} from "@/lib/entitlements/enforce";
import { validateMemberMutation } from "@/lib/orgs/rbac";
import { createOrgSchema, slugifyOrgName } from "@/lib/orgs/validation";

describe("Organizations RBAC, Slug Validation & Entitlements", () => {
  it("enforces role hierarchy and prevents demoting or revoking the sole active owner", () => {
    // Member cannot mutate anyone
    expect(
      validateMemberMutation({
        actorRole: "member",
        targetCurrentRole: "member",
        targetCurrentStatus: "active",
        nextStatus: "revoked",
        activeOwnerCount: 1,
      }),
    ).toMatchObject({ ok: false, status: 403 });

    // Admin cannot revoke or modify owner or promote to owner
    expect(
      validateMemberMutation({
        actorRole: "admin",
        targetCurrentRole: "owner",
        targetCurrentStatus: "active",
        nextStatus: "revoked",
        activeOwnerCount: 2,
      }),
    ).toMatchObject({ ok: false, status: 403 });

    expect(
      validateMemberMutation({
        actorRole: "admin",
        targetCurrentRole: "member",
        targetCurrentStatus: "active",
        nextRole: "owner",
        activeOwnerCount: 1,
      }),
    ).toMatchObject({ ok: false, status: 403 });

    // Admin CAN promote/revoke a regular member
    expect(
      validateMemberMutation({
        actorRole: "admin",
        targetCurrentRole: "member",
        targetCurrentStatus: "active",
        nextRole: "admin",
        activeOwnerCount: 1,
      }),
    ).toEqual({ ok: true });

    // Owner cannot revoke or demote sole active owner
    expect(
      validateMemberMutation({
        actorRole: "owner",
        targetCurrentRole: "owner",
        targetCurrentStatus: "active",
        nextStatus: "revoked",
        activeOwnerCount: 1,
      }),
    ).toMatchObject({ ok: false, status: 409 });

    expect(
      validateMemberMutation({
        actorRole: "owner",
        targetCurrentRole: "owner",
        targetCurrentStatus: "active",
        nextRole: "admin",
        activeOwnerCount: 1,
      }),
    ).toMatchObject({ ok: false, status: 409 });

    // When there are 2 active owners, one can be demoted
    expect(
      validateMemberMutation({
        actorRole: "owner",
        targetCurrentRole: "owner",
        targetCurrentStatus: "active",
        nextRole: "admin",
        activeOwnerCount: 2,
      }),
    ).toEqual({ ok: true });
  });

  it("slugifies organization names cleanly and validates createOrgSchema", () => {
    expect(slugifyOrgName("  Pineforge Legal & Advisory!  ")).toBe(
      "pineforge-legal-advisory",
    );
    expect(createOrgSchema.safeParse({ name: "A" }).success).toBe(false);
    expect(
      createOrgSchema.safeParse({ name: "Acme Corp", slug: "acme-corp" }).success,
    ).toBe(true);
    expect(
      createOrgSchema.safeParse({ name: "Acme Corp", slug: "Bad Slug!" }).success,
    ).toBe(false);
  });

  it("enforces Team tier requirement and 10-seat allowance", () => {
    expect(checkOrgCreateEntitlement("free")).toMatchObject({
      code: "TEAM_PLAN_REQUIRED",
      requiredTier: "team",
    });
    expect(checkOrgCreateEntitlement("pro")).toMatchObject({
      code: "TEAM_PLAN_REQUIRED",
      requiredTier: "team",
    });
    expect(checkOrgCreateEntitlement("team")).toBeNull();

    expect(checkOrgSeatEntitlement("pro", 1)).toMatchObject({
      code: "TEAM_PLAN_REQUIRED",
    });
    expect(checkOrgSeatEntitlement("team", 9)).toBeNull();
    expect(checkOrgSeatEntitlement("team", 10)).toMatchObject({
      code: "TEAM_SEAT_LIMIT_EXCEEDED",
      limit: 10,
      currentUsage: 10,
    });
  });
});
