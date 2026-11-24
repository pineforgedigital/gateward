import { describe, expect, it } from "vitest";
import { isDevBillingSimulatorEnabled } from "../../billing/provider";
import {
  checkAuditExportEntitlement,
  checkBrandingUpdateEntitlement,
  checkContactRequestEntitlement,
  checkDropboxCreateEntitlement,
  checkTransferInitEntitlement,
} from "../enforce";
import { getPlanLimits, normalizePlanTier } from "../plans";

describe("Gateward SaaS Entitlements Engine", () => {
  it("normalizes unknown tier values safely to free and defines monotonic limits", () => {
    expect(normalizePlanTier("free")).toBe("free");
    expect(normalizePlanTier("pro")).toBe("pro");
    expect(normalizePlanTier("team")).toBe("team");
    expect(normalizePlanTier("enterprise")).toBe("free");
    expect(normalizePlanTier(undefined)).toBe("free");

    const free = getPlanLimits("free");
    const pro = getPlanLimits("pro");
    const team = getPlanLimits("team");

    expect(free.maxTransferSizeBytes).toBe(100 * 1024 * 1024);
    expect(pro.maxTransferSizeBytes).toBe(5 * 1024 * 1024 * 1024);
    expect(team.maxTransferSizeBytes).toBe(10 * 1024 * 1024 * 1024);
    expect(free.maxFilesPerBundle).toBe(5);
    expect(pro.maxFilesPerBundle).toBe(50);
    expect(team.teamSeatAllowance).toBe(10);
  });

  it("enforces transfer size, count, and non-burn TTL while keeping Burn After View 7d free", () => {
    // Valid free burn-after-view with 7-day unopened window MUST pass
    expect(
      checkTransferInitEntitlement("free", {
        totalSizeBytes: 50 * 1024 * 1024,
        ttlSeconds: 604_800,
        burnAfterView: true,
        currentActiveTransfers: 4,
      }),
    ).toBeNull();

    // Non-burn 7-day TTL on Free MUST fail -> Pro
    const ttlViolation = checkTransferInitEntitlement("free", {
      totalSizeBytes: 1024,
      ttlSeconds: 604_800,
      burnAfterView: false,
      currentActiveTransfers: 0,
    });
    expect(ttlViolation?.code).toBe("MAX_TTL_EXCEEDED");
    expect(ttlViolation?.requiredTier).toBe("pro");

    // > 100 MiB on Free -> Pro; > 5 GiB on Pro -> Team
    const sizeFree = checkTransferInitEntitlement("free", {
      totalSizeBytes: 100 * 1024 * 1024 + 1,
      ttlSeconds: 86_400,
      burnAfterView: false,
      currentActiveTransfers: 0,
    });
    expect(sizeFree?.code).toBe("MAX_TRANSFER_SIZE");
    expect(sizeFree?.requiredTier).toBe("pro");

    const sizePro = checkTransferInitEntitlement("pro", {
      totalSizeBytes: 6 * 1024 * 1024 * 1024,
      ttlSeconds: 86_400,
      burnAfterView: false,
      currentActiveTransfers: 100,
    });
    expect(sizePro?.code).toBe("MAX_TRANSFER_SIZE");
    expect(sizePro?.requiredTier).toBe("team");

    // 10 GiB on Team succeeds with unlimited active transfers
    expect(
      checkTransferInitEntitlement("team", {
        totalSizeBytes: 10 * 1024 * 1024 * 1024,
        ttlSeconds: 604_800,
        burnAfterView: false,
        currentActiveTransfers: 250,
      }),
    ).toBeNull();

    // Active outbound limit on Free (5)
    const countViolation = checkTransferInitEntitlement("free", {
      totalSizeBytes: 1024,
      ttlSeconds: 86_400,
      burnAfterView: false,
      currentActiveTransfers: 5,
    });
    expect(countViolation?.code).toBe("MAX_ACTIVE_TRANSFERS");
    expect(countViolation?.limit).toBe(5);
  });

  it("enforces dropbox, contact, branding (allowing null resets), and audit export rules", () => {
    expect(
      checkDropboxCreateEntitlement("free", {
        maxSizeBytes: 100 * 1024 * 1024,
        ttlSeconds: 86_400,
        currentActiveDropboxes: 0,
      }),
    ).toBeNull();

    expect(
      checkDropboxCreateEntitlement("free", {
        maxSizeBytes: 100 * 1024 * 1024,
        ttlSeconds: 86_400,
        currentActiveDropboxes: 1,
      })?.code,
    ).toBe("MAX_ACTIVE_DROPBOXES");

    expect(checkContactRequestEntitlement("free", 2)).toBeNull();
    expect(checkContactRequestEntitlement("free", 3)?.code).toBe(
      "MAX_VERIFIED_CONTACTS",
    );
    expect(checkContactRequestEntitlement("pro", 100)).toBeNull();

    // Free users CAN clear branding fields back to null, but CANNOT set custom branding
    expect(
      checkBrandingUpdateEntitlement("free", {
        org_name: null,
        brand_logo_url: null,
        brand_accent_hex: null,
      }),
    ).toBeNull();
    expect(
      checkBrandingUpdateEntitlement("free", {
        org_name: "Acme Security",
      })?.code,
    ).toBe("CUSTOM_BRANDING_REQUIRED");
    expect(
      checkBrandingUpdateEntitlement("pro", {
        org_name: "Acme Security",
      }),
    ).toBeNull();

    expect(checkAuditExportEntitlement("free")?.code).toBe(
      "AUDIT_EXPORT_REQUIRED",
    );
    expect(checkAuditExportEntitlement("pro")).toBeNull();
    expect(checkAuditExportEntitlement("team")).toBeNull();
  });

  it("fails closed in production unless ENABLE_DEV_BILLING_SIMULATOR=true", () => {
    expect(isDevBillingSimulatorEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(isDevBillingSimulatorEnabled({ NODE_ENV: "test" })).toBe(true);
    expect(isDevBillingSimulatorEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(
      isDevBillingSimulatorEnabled({
        NODE_ENV: "production",
        ENABLE_DEV_BILLING_SIMULATOR: "false",
      }),
    ).toBe(false);
    expect(
      isDevBillingSimulatorEnabled({
        NODE_ENV: "production",
        ENABLE_DEV_BILLING_SIMULATOR: "true",
      }),
    ).toBe(true);
  });
});
