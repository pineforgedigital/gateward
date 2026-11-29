export const PLAN_TIERS = ["free", "pro", "team"] as const;

export type PlanTier = (typeof PLAN_TIERS)[number];

export interface PlanLimits {
  readonly tier: PlanTier;
  readonly displayName: string;
  readonly monthlyPriceUsd: number;
  readonly annualMonthlyPriceUsd: number;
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
    maxTransferSizeBytes: 100 * 1024 * 1024, // 100 MiB
    maxActiveTransfers: 5,
    maxTtlSeconds: 86_400, // 24 hours (Burn After View allows up to 7d unopened)
    maxActiveDropboxes: 1,
    maxActiveRooms: 1,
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
    monthlyPriceUsd: 15,
    annualMonthlyPriceUsd: 12,
    maxTransferSizeBytes: 5 * 1024 * 1024 * 1024, // 5 GiB
    maxActiveTransfers: null,
    maxTtlSeconds: 604_800, // 7 days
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
    monthlyPriceUsd: 39,
    annualMonthlyPriceUsd: 32,
    maxTransferSizeBytes: 10 * 1024 * 1024 * 1024, // 10 GiB
    maxActiveTransfers: null,
    maxTtlSeconds: 604_800, // 7 days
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
    teamSeatAllowance: 10,
  },
};

export function isPlanTier(value: unknown): value is PlanTier {
  return value === "free" || value === "pro" || value === "team";
}

export function normalizePlanTier(value: unknown): PlanTier {
  return isPlanTier(value) ? value : "free";
}

export function getPlanLimits(tier: PlanTier): PlanLimits {
  return PLAN_CATALOG[tier];
}
