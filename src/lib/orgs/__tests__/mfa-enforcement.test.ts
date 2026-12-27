import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
}));

import {
  assertCanDisableMfaFactor,
  assertOrgMemberMfa,
  evaluateUserMfaCompliance,
} from "@/lib/orgs/mfa-enforcement";

describe("orgs/mfa-enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("evaluates compliance as satisfied by TOTP OR at least one Passkey", () => {
    expect(evaluateUserMfaCompliance({ totpEnabled: false, passkeyCount: 0 })).toBe(false);
    expect(evaluateUserMfaCompliance({ totpEnabled: true, passkeyCount: 0 })).toBe(true);
    expect(evaluateUserMfaCompliance({ totpEnabled: false, passkeyCount: 1 })).toBe(true);
    expect(evaluateUserMfaCompliance({ totpEnabled: true, passkeyCount: 2 })).toBe(true);
  });

  it("no-ops when organizationId is null or org does not enforce MFA", async () => {
    expect(await assertOrgMemberMfa("user-1", null)).toBeNull();
    expect(mocks.queryMock).not.toHaveBeenCalled();

    mocks.queryMock.mockResolvedValueOnce({
      rows: [{ require_member_mfa: false, mfa_compliant: false }],
    });
    expect(await assertOrgMemberMfa("user-1", "org-1")).toBeNull();
  });

  it("blocks non-compliant members with 403 ORG_MFA_REQUIRED when org enforces MFA", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [{ require_member_mfa: true, mfa_compliant: false }],
    });

    const response = await assertOrgMemberMfa("user-1", "org-1");
    expect(response).not.toBeNull();
    expect(response?.status).toBe(403);
    const body = (await response?.json()) as { code: string; organization_id: string };
    expect(body.code).toBe("ORG_MFA_REQUIRED");
    expect(body.organization_id).toBe("org-1");
  });

  it("allows members once Passkey or TOTP is enrolled", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [{ require_member_mfa: true, mfa_compliant: true }],
    });
    expect(await assertOrgMemberMfa("user-1", "org-1")).toBeNull();
  });

  it("prevents removing the last MFA factor with 409 ORG_MFA_POLICY_LOCK while an enforcing org is active", async () => {
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [{ totp_enabled: true, passkey_count: "0" }],
      })
      .mockResolvedValueOnce({
        rows: [{ name: "Acme Legal" }],
      });

    const response = await assertCanDisableMfaFactor("user-1", "totp");
    expect(response).not.toBeNull();
    expect(response?.status).toBe(409);
    const body = (await response?.json()) as {
      code: string;
      organization_names: string[];
    };
    expect(body.code).toBe("ORG_MFA_POLICY_LOCK");
    expect(body.organization_names).toEqual(["Acme Legal"]);
  });

  it("allows removing TOTP when a Passkey remains enrolled", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [{ totp_enabled: true, passkey_count: "1" }],
    });

    const response = await assertCanDisableMfaFactor("user-1", "totp");
    expect(response).toBeNull();
    expect(mocks.queryMock).toHaveBeenCalledTimes(1);
  });
});
