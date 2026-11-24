import { describe, expect, it } from "vitest";
import {
  buildDomainVerificationTxtName,
  isDevDomainVerifyOverrideAllowed,
  isPrimaryAppHost,
  normalizeCustomHostname,
  validateCustomHostname,
  verifyCustomDomainTxt,
} from "@/lib/orgs/domains";

describe("Multi-tenant custom domain validation & DNS verification", () => {
  it("validates RFC custom domains and rejects IPs, localhost, wildcards, internal TLDs, and primary hosts", () => {
    const prodEnv = { NEXT_PUBLIC_APP_URL: "https://gateward.dev" };

    expect(validateCustomHostname("Vault.AcmeCPA.com.", prodEnv)).toEqual({
      ok: true,
      hostname: "vault.acmecpa.com",
    });

    for (const invalid of [
      "",
      "localhost",
      "127.0.0.1",
      "vault.local",
      "drop.internal",
      "*.acmecpa.com",
      "https://vault.acmecpa.com",
      "vault.acmecpa.com:3000",
      "vault.acmecpa.com/path",
      "gateward.dev",
      "sub.gateward.dev",
      "singlelabel",
    ]) {
      expect(
        validateCustomHostname(invalid, prodEnv).ok,
        `expected invalid hostname: ${invalid}`,
      ).toBe(false);
    }

    expect(normalizeCustomHostname("Vault.AcmeCPA.com.:443")).toBe(
      "vault.acmecpa.com",
    );
    expect(isPrimaryAppHost("gateward.dev", prodEnv)).toBe(true);
    expect(isPrimaryAppHost("localhost:3000", prodEnv)).toBe(true);
    expect(isPrimaryAppHost("vault.acmecpa.com", prodEnv)).toBe(false);
  });

  it("verifies TXT records via DNS and gates local dev override strictly on localhost app URL", async () => {
    expect(buildDomainVerificationTxtName("vault.acmecpa.com")).toBe(
      "_gateward-verify.vault.acmecpa.com",
    );

    expect(
      isDevDomainVerifyOverrideAllowed({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
        ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE: "true",
      }),
    ).toBe(false);

    expect(
      isDevDomainVerifyOverrideAllowed({
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3001",
        ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE: "true",
      }),
    ).toBe(true);

    const txtOk = await verifyCustomDomainTxt(
      "vault.acmecpa.com",
      "gw-verify-abc123",
      {
        resolver: async () => [["v=spf1 ~all"], ["gw-verify-", "abc123"]],
      },
    );
    expect(txtOk.verified).toBe(true);

    const txtMismatch = await verifyCustomDomainTxt(
      "vault.acmecpa.com",
      "gw-verify-abc123",
      {
        resolver: async () => [["gw-verify-wrong"]],
      },
    );
    expect(txtMismatch.verified).toBe(false);
  });
});
