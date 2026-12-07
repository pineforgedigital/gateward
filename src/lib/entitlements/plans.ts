export const PLAN_TIERS = ["free", "pro", "team"] as const;

export type PlanTier = (typeof PLAN_TIERS)[number];

export interface PlanLimits {
  readonly tier: PlanTier;
  readonly displayName: string;
  readonly monthlyPriceUsd: number;
  readonly annualMonthlyPriceUsd: number;
  readonly extraSeatMonthlyPriceUsd: number | null;
  readonly maxTransferSizeBytes: number;
  readonly maxActiveTransfers: number | null;
  readonly maxTtlSeconds: number;
  readonly maxActiveDropboxes: number | null;
  readonly maxActiveRooms: number | null;
  readonly maxActiveMatters: number | null;
  readonly maxTemplates: number | null;
  readonly maxRoomItems: number;
  readonly maxVerifiedContacts: number | null;
  readonly maxFilesPerBundle: number;
  readonly maxBatchRecipients: number;
  readonly maxReminderCheckpoints: number;
  readonly customBranding: boolean;
  readonly auditExport: boolean;
  readonly teamSeatAllowance: number;
}

export const PLAN_CATALOG: Readonly<Record<PlanTier, PlanLimits>> = {
  free: {
    tier: "free",
    displayName: "Free",
    monthlyPriceUsd: 0,
    annualMonthlyPriceUsd: 0,
    extraSeatMonthlyPriceUsd: null,
    maxTransferSizeBytes: 100 * 1024 * 1024, // 100 MB
    maxActiveTransfers: 5,
    maxTtlSeconds: 604_800, // 7 days
    maxActiveDropboxes: 2,
    maxActiveRooms: 2,
    maxActiveMatters: 3,
    maxTemplates: 3,
    maxRoomItems: 25,
    maxVerifiedContacts: 3,
    maxFilesPerBundle: 5,
    maxBatchRecipients: 5,
    maxReminderCheckpoints: 1,
    customBranding: false,
    auditExport: false,
    teamSeatAllowance: 1,
  },
  pro: {
    tier: "pro",
    displayName: "Pro",
    monthlyPriceUsd: 12,
    annualMonthlyPriceUsd: 10,
    extraSeatMonthlyPriceUsd: null,
    maxTransferSizeBytes: 2 * 1024 * 1024 * 1024, // 2 GB
    maxActiveTransfers: null,
    maxTtlSeconds: 2_592_000, // 30 days
    maxActiveDropboxes: null,
    maxActiveRooms: null,
    maxActiveMatters: null,
    maxTemplates: null,
    maxRoomItems: 100,
    maxVerifiedContacts: null,
    maxFilesPerBundle: 50,
    maxBatchRecipients: 25,
    maxReminderCheckpoints: 3,
    customBranding: true,
    auditExport: true,
    teamSeatAllowance: 1,
  },
  team: {
    tier: "team",
    displayName: "Team",
    monthlyPriceUsd: 29,
    annualMonthlyPriceUsd: 29,
    extraSeatMonthlyPriceUsd: 9,
    maxTransferSizeBytes: 5 * 1024 * 1024 * 1024, // 5 GB
    maxActiveTransfers: null,
    maxTtlSeconds: 2_592_000, // 30 days
    maxActiveDropboxes: null,
    maxActiveRooms: null,
    maxActiveMatters: null,
    maxTemplates: null,
    maxRoomItems: 100,
    maxVerifiedContacts: null,
    maxFilesPerBundle: 50,
    maxBatchRecipients: 50,
    maxReminderCheckpoints: 3,
    customBranding: true,
    auditExport: true,
    teamSeatAllowance: 3,
  },
};

export function isPlanTier(value: unknown): value is PlanTier {
  return value === "free" || value === "pro" || value === "team";
}

export function normalizePlanTier(value: unknown): PlanTier {
  return isPlanTier(value) ? value : "free";
}

/**
 * Resolves a user's effective plan tier, applying an active `plan_override_tier`
 * when present and unexpired without modifying Stripe billing fields.
 */
export function resolveEffectivePlanTier(
  planTier: unknown,
  overrideTier?: unknown,
  overrideExpiresAt?: Date | string | null,
  nowMs: number = Date.now(),
): PlanTier {
  if (isPlanTier(overrideTier)) {
    if (overrideExpiresAt === null || overrideExpiresAt === undefined) {
      return overrideTier;
    }
    const expiresMs =
      overrideExpiresAt instanceof Date
        ? overrideExpiresAt.getTime()
        : Date.parse(String(overrideExpiresAt));
    if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
      return overrideTier;
    }
  }
  return normalizePlanTier(planTier);
}

export const MAX_EXTRA_TEAM_SEATS = 250;

export function getEffectiveOrgSeatAllowance(
  ownerTier: PlanTier,
  extraTeamSeats: number = 0,
): number {
  const baseAllowance = getPlanLimits(ownerTier).teamSeatAllowance;
  if (ownerTier !== "team") {
    return baseAllowance;
  }
  const normalizedExtra = Number.isFinite(extraTeamSeats)
    ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(extraTeamSeats)))
    : 0;
  return baseAllowance + normalizedExtra;
}

export function getPlanLimits(tier: PlanTier): PlanLimits {
  return PLAN_CATALOG[tier];
}
