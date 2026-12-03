import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXPIRATION_PRESETS } from "@/components/send/types";
import type { EffectiveOrgPolicy } from "@/lib/orgs/policies";
import {
  clampQuickSecretPresetId,
  getQuickSecretExpirationPresets,
  QUICK_SECRET_DEFAULT_TTL_SECONDS,
  QUICK_SECRET_MAX_TTL_SECONDS,
  resolveQuickSecretDefaults,
} from "@/lib/transfers/quick-secret";

function makePolicy(
  overrides: Partial<EffectiveOrgPolicy> = {},
): EffectiveOrgPolicy {
  return {
    organizationIds: ["org-1"],
    requirePin: false,
    forceBurnAfterView: false,
    maxTtlSeconds: null,
    requireSplitKeyEmail: false,
    enforceWatermarkPreview: false,
    allowedRecipientDomains: null,
    ...overrides,
  };
}

describe("Quick Secret / Password mode helpers", () => {
  it("filters expiration presets to burn-after-view through 7 days (excluding 30d)", () => {
    const filtered = getQuickSecretExpirationPresets(EXPIRATION_PRESETS);
    const ids = filtered.map((p) => p.id);

    expect(ids).toEqual(["24h", "burn", "1h", "3d", "7d"]);
    expect(ids).not.toContain("30d");
    expect(
      filtered.every(
        (p) => p.burnAfterView || p.ttlSeconds <= QUICK_SECRET_MAX_TTL_SECONDS,
      ),
    ).toBe(true);
  });

  it("defaults to 24h magic link on free and pro plans when no org policy restricts it", () => {
    const freeDefaults = resolveQuickSecretDefaults({
      planTier: "free",
      policy: null,
    });
    expect(freeDefaults).toEqual({
      presetId: "24h",
      ttlSeconds: QUICK_SECRET_DEFAULT_TTL_SECONDS,
      burnAfterView: false,
      maxDownloads: null,
      pinEnabled: false,
      watermarkPreview: false,
      deliveryChannel: "magic_link",
    });

    const proDefaults = resolveQuickSecretDefaults({
      planTier: "pro",
      policy: null,
    });
    expect(proDefaults.presetId).toBe("24h");
    expect(proDefaults.ttlSeconds).toBe(86_400);
  });

  it("enforces org policy floors (forceBurn, requirePin, maxTtl, watermark, split-key email)", () => {
    const strict = resolveQuickSecretDefaults({
      planTier: "team",
      policy: makePolicy({
        forceBurnAfterView: true,
        requirePin: true,
        enforceWatermarkPreview: true,
        requireSplitKeyEmail: true,
        maxTtlSeconds: 3600,
      }),
    });

    expect(strict).toEqual({
      presetId: "burn",
      ttlSeconds: 3600,
      burnAfterView: true,
      maxDownloads: 1,
      pinEnabled: true,
      watermarkPreview: true,
      deliveryChannel: "email",
    });

    const shortTtl = resolveQuickSecretDefaults({
      planTier: "pro",
      policy: makePolicy({ maxTtlSeconds: 3600 }),
    });
    expect(shortTtl.presetId).toBe("1h");
    expect(shortTtl.ttlSeconds).toBe(3600);
  });

  it("clamps selected presets to [burn, 7d] and plan/policy ceilings", () => {
    expect(
      clampQuickSecretPresetId("30d", { planTier: "pro", policy: null }),
    ).toBe("7d");
    expect(
      clampQuickSecretPresetId("7d", { planTier: "free", policy: null }),
    ).toBe("7d");
    expect(
      clampQuickSecretPresetId("7d", {
        planTier: "pro",
        policy: makePolicy({ maxTtlSeconds: 259_200 }),
      }),
    ).toBe("3d");
    expect(
      clampQuickSecretPresetId("24h", {
        planTier: "team",
        policy: makePolicy({ forceBurnAfterView: true }),
      }),
    ).toBe("burn");
  });

  it("keeps unencrypted secrets/keys out of localStorage in send & reveal components", () => {
    const root = process.cwd();
    const filesToCheck = [
      "src/components/send/useSendFormState.ts",
      "src/components/send/SendPayloadComposer.tsx",
      "src/components/reveal/RevealPayloadView.tsx",
      "src/components/reveal/RevealTransferClient.tsx",
      "src/components/reveal/useRevealActions.ts",
    ];

    for (const rel of filesToCheck) {
      const content = readFileSync(resolve(root, rel), "utf8");
      expect(content).not.toMatch(/localStorage|sessionStorage/);
    }
  });
});
