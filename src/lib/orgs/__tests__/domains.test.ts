import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDomainVerificationTxtName,
  CUSTOM_DOMAIN_CACHE_MAX_ENTRIES,
  CUSTOM_DOMAIN_CACHE_TTL_MS,
  getCustomDomainCacheSize,
  invalidateCustomDomainCache,
  isDevDomainVerifyOverrideAllowed,
  isPrimaryAppHost,
  normalizeCustomHostname,
  resolveVerifiedCustomDomainOrgId,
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

  describe("30s bounded cache, invalidation & error handling", () => {
    beforeEach(() => {
      invalidateCustomDomainCache();
    });

    it("caches verified lookups for 30s, invalidates on mutation, and refreshes after TTL", async () => {
      const prodEnv = { NEXT_PUBLIC_APP_URL: "https://gateward.dev" };
      const queryFn = vi.fn(async () => ({
        rows: [{ organization_id: "org-123" }],
        command: "SELECT",
        rowCount: 1,
        oid: 0,
        fields: [],
      }));

      const t0 = 1_700_000_000_000;
      const first = await resolveVerifiedCustomDomainOrgId("vault.acme.com", prodEnv, {
        nowMs: t0,
        queryFn: queryFn as never,
      });
      const second = await resolveVerifiedCustomDomainOrgId("VAULT.ACME.COM.:443", prodEnv, {
        nowMs: t0 + 10_000,
        queryFn: queryFn as never,
      });

      expect(first).toEqual({ orgId: "org-123", hostname: "vault.acme.com" });
      expect(second).toEqual({ orgId: "org-123", hostname: "vault.acme.com" });
      expect(queryFn).toHaveBeenCalledTimes(1);

      // Invalidation immediately forces a DB lookup on next request
      invalidateCustomDomainCache("vault.acme.com");
      await resolveVerifiedCustomDomainOrgId("vault.acme.com", prodEnv, {
        nowMs: t0 + 11_000,
        queryFn: queryFn as never,
      });
      expect(queryFn).toHaveBeenCalledTimes(2);

      // TTL expiration (> 30s) re-queries Postgres cleanly
      await resolveVerifiedCustomDomainOrgId("vault.acme.com", prodEnv, {
        nowMs: t0 + 11_000 + CUSTOM_DOMAIN_CACHE_TTL_MS + 1,
        queryFn: queryFn as never,
      });
      expect(queryFn).toHaveBeenCalledTimes(3);
    });

    it("never negative-caches null on transient DB errors, while caching genuine 0-row misses", async () => {
      const prodEnv = { NEXT_PUBLIC_APP_URL: "https://gateward.dev" };
      const t0 = 1_700_000_000_000;

      const failingThenRecovering = vi
        .fn()
        .mockRejectedValueOnce(new Error("ECONNRESET"))
        .mockResolvedValueOnce({
          rows: [{ organization_id: "org-recovered" }],
          command: "SELECT",
          rowCount: 1,
          oid: 0,
          fields: [],
        });

      const failedAttempt = await resolveVerifiedCustomDomainOrgId(
        "flaky.example.com",
        prodEnv,
        { nowMs: t0, queryFn: failingThenRecovering as never },
      );
      expect(failedAttempt).toBeNull();
      expect(getCustomDomainCacheSize()).toBe(0);

      const recoveredAttempt = await resolveVerifiedCustomDomainOrgId(
        "flaky.example.com",
        prodEnv,
        { nowMs: t0 + 100, queryFn: failingThenRecovering as never },
      );
      expect(recoveredAttempt).toEqual({
        orgId: "org-recovered",
        hostname: "flaky.example.com",
      });
      expect(failingThenRecovering).toHaveBeenCalledTimes(2);

      // Genuine 0-row miss is cached cleanly
      const missQuery = vi.fn(async () => ({
        rows: [],
        command: "SELECT",
        rowCount: 0,
        oid: 0,
        fields: [],
      }));
      expect(
        await resolveVerifiedCustomDomainOrgId("unknown.example.com", prodEnv, {
          nowMs: t0,
          queryFn: missQuery as never,
        }),
      ).toBeNull();
      expect(
        await resolveVerifiedCustomDomainOrgId("unknown.example.com", prodEnv, {
          nowMs: t0 + 5_000,
          queryFn: missQuery as never,
        }),
      ).toBeNull();
      expect(missQuery).toHaveBeenCalledTimes(1);
    });

    it("caps cache growth at 500 entries with eviction", async () => {
      const prodEnv = { NEXT_PUBLIC_APP_URL: "https://gateward.dev" };
      const t0 = 1_700_000_000_000;
      const queryFn = vi.fn(async () => ({
        rows: [],
        command: "SELECT",
        rowCount: 0,
        oid: 0,
        fields: [],
      }));

      for (let i = 0; i < CUSTOM_DOMAIN_CACHE_MAX_ENTRIES + 25; i++) {
        await resolveVerifiedCustomDomainOrgId(`host${i}.example.com`, prodEnv, {
          nowMs: t0,
          queryFn: queryFn as never,
        });
      }
      expect(getCustomDomainCacheSize()).toBe(CUSTOM_DOMAIN_CACHE_MAX_ENTRIES);
    });
  });
});
