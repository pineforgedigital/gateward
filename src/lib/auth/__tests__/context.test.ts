import { describe, expect, it } from "vitest";
import {
  assertApiKeyOrgAccess,
  resolveScopedTargetOrgId,
  type AuthContext,
} from "@/lib/auth/context";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function makeAuth(
  overrides: Partial<Pick<AuthContext, "authType" | "apiKeyOrganizationId">>,
): Pick<AuthContext, "authType" | "apiKeyOrganizationId"> {
  return {
    authType: overrides.authType ?? "session",
    apiKeyOrganizationId: overrides.apiKeyOrganizationId ?? null,
  };
}

describe("API key organization scope enforcement", () => {
  it("allows browser sessions and unscoped personal API keys across personal and org resources", () => {
    const sessionAuth = makeAuth({ authType: "session", apiKeyOrganizationId: null });
    expect(assertApiKeyOrgAccess(sessionAuth, null)).toBeNull();
    expect(assertApiKeyOrgAccess(sessionAuth, ORG_A)).toBeNull();
    expect(assertApiKeyOrgAccess(sessionAuth, ORG_B)).toBeNull();

    const personalKey = makeAuth({ authType: "api_key", apiKeyOrganizationId: null });
    expect(assertApiKeyOrgAccess(personalKey, null)).toBeNull();
    expect(assertApiKeyOrgAccess(personalKey, ORG_A)).toBeNull();
    expect(assertApiKeyOrgAccess(personalKey, ORG_B)).toBeNull();
  });

  it("restricts org-scoped API keys strictly to their bound organization", async () => {
    const orgAKey = makeAuth({ authType: "api_key", apiKeyOrganizationId: ORG_A });

    expect(assertApiKeyOrgAccess(orgAKey, ORG_A)).toBeNull();

    const crossOrgRes = assertApiKeyOrgAccess(orgAKey, ORG_B);
    expect(crossOrgRes).not.toBeNull();
    expect(crossOrgRes!.status).toBe(403);
    expect(await crossOrgRes!.json()).toMatchObject({
      code: "API_KEY_ORG_SCOPE_MISMATCH",
    });

    const personalRes = assertApiKeyOrgAccess(orgAKey, null);
    expect(personalRes).not.toBeNull();
    expect(personalRes!.status).toBe(403);
    expect(await personalRes!.json()).toMatchObject({
      code: "API_KEY_ORG_SCOPE_MISMATCH",
    });
  });

  it("defaults omitted organization_id to apiKeyOrganizationId while preserving explicit cross-scope values for rejection", () => {
    const orgAKey = makeAuth({ authType: "api_key", apiKeyOrganizationId: ORG_A });

    expect(resolveScopedTargetOrgId(orgAKey, undefined)).toBe(ORG_A);
    expect(resolveScopedTargetOrgId(orgAKey, ORG_A)).toBe(ORG_A);
    expect(resolveScopedTargetOrgId(orgAKey, ORG_B)).toBe(ORG_B);
    expect(resolveScopedTargetOrgId(orgAKey, null)).toBeNull();
  });
});
