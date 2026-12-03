import type {
  DeliveryChannel,
  ExpirationPreset,
  ExpirationPresetId,
} from "@/components/send/types";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import type { EffectiveOrgPolicy } from "@/lib/orgs/policies";

export const QUICK_SECRET_DEFAULT_TTL_SECONDS = 86_400; // 24 hours
export const QUICK_SECRET_MAX_TTL_SECONDS = 604_800; // 7 days

export const QUICK_SECRET_PRESET_IDS: readonly ExpirationPresetId[] = [
  "24h",
  "burn",
  "1h",
  "3d",
  "7d",
] as const;

export interface QuickSecretDefaults {
  presetId: ExpirationPresetId;
  ttlSeconds: number;
  burnAfterView: boolean;
  maxDownloads: number | null;
  pinEnabled: boolean;
  watermarkPreview: boolean;
  deliveryChannel: DeliveryChannel;
}

/**
 * Filters expiration presets for Quick Secret / Password mode:
 * Delete-after-viewing plus 1 hour up to 7 days max.
 */
export function getQuickSecretExpirationPresets(
  presets: readonly ExpirationPreset[],
): ExpirationPreset[] {
  const allowed = new Set<ExpirationPresetId>(QUICK_SECRET_PRESET_IDS);
  return presets.filter((preset) => allowed.has(preset.id));
}

function mapBoundedTtlToQuickPresetId(
  targetSeconds: number,
  burnAfterView: boolean,
  maxAllowedSeconds: number,
): ExpirationPresetId {
  if (burnAfterView) return "burn";
  const capped = Math.min(
    targetSeconds,
    maxAllowedSeconds,
    QUICK_SECRET_MAX_TTL_SECONDS,
  );
  if (capped <= 3600) return "1h";
  if (capped <= 86_400) return "24h";
  if (capped <= 259_200) return "3d";
  return "7d";
}

/**
 * Computes Quick Secret / Password defaults: 24-hour expiration by default,
 * customizable from burn-after-view up to 7 days, while respecting plan
 * entitlements and active organization policy floors.
 */
export function resolveQuickSecretDefaults(params: {
  planTier: PlanTier;
  policy: EffectiveOrgPolicy | null;
  currentDeliveryChannel?: DeliveryChannel;
}): QuickSecretDefaults {
  const limits = getPlanLimits(params.planTier);
  const maxAllowedTtl = params.policy?.maxTtlSeconds
    ? Math.min(
        limits.maxTtlSeconds,
        params.policy.maxTtlSeconds,
        QUICK_SECRET_MAX_TTL_SECONDS,
      )
    : Math.min(limits.maxTtlSeconds, QUICK_SECRET_MAX_TTL_SECONDS);

  const forceBurn = Boolean(params.policy?.forceBurnAfterView);
  const presetId = mapBoundedTtlToQuickPresetId(
    QUICK_SECRET_DEFAULT_TTL_SECONDS,
    forceBurn,
    maxAllowedTtl,
  );
  const ttlSeconds =
    presetId === "burn"
      ? Math.min(QUICK_SECRET_MAX_TTL_SECONDS, maxAllowedTtl)
      : presetId === "1h"
        ? 3600
        : presetId === "24h"
          ? 86_400
          : presetId === "3d"
            ? 259_200
            : 604_800;

  return {
    presetId,
    ttlSeconds,
    burnAfterView: forceBurn,
    maxDownloads: forceBurn ? 1 : null,
    pinEnabled: Boolean(params.policy?.requirePin),
    watermarkPreview: Boolean(params.policy?.enforceWatermarkPreview),
    deliveryChannel: params.policy?.requireSplitKeyEmail
      ? "email"
      : (params.currentDeliveryChannel ?? "magic_link"),
  };
}

/**
 * Clamps a user-selected expiration preset inside Quick Secret mode so it
 * never exceeds 7 days, the plan TTL limit, or organization policy rules.
 */
export function clampQuickSecretPresetId(
  presetId: ExpirationPresetId,
  params: {
    planTier: PlanTier;
    policy: EffectiveOrgPolicy | null;
  },
): ExpirationPresetId {
  if (params.policy?.forceBurnAfterView) {
    return "burn";
  }
  if (presetId === "burn") {
    return "burn";
  }

  const limits = getPlanLimits(params.planTier);
  const maxAllowedTtl = params.policy?.maxTtlSeconds
    ? Math.min(
        limits.maxTtlSeconds,
        params.policy.maxTtlSeconds,
        QUICK_SECRET_MAX_TTL_SECONDS,
      )
    : Math.min(limits.maxTtlSeconds, QUICK_SECRET_MAX_TTL_SECONDS);

  const targetTtl =
    presetId === "1h"
      ? 3600
      : presetId === "24h"
        ? 86_400
        : presetId === "3d"
          ? 259_200
          : 604_800;

  return mapBoundedTtlToQuickPresetId(targetTtl, false, maxAllowedTtl);
}
