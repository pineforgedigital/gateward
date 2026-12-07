import { query } from "@/lib/db";
import {
  getEffectiveOrgSeatAllowance,
  getPlanLimits,
  type PlanTier,
} from "@/lib/entitlements/plans";
import { jsonNoStore } from "@/lib/transfers/responses";

export type EntitlementDenialCode =
  | "MAX_TRANSFER_SIZE"
  | "MAX_ACTIVE_TRANSFERS"
  | "MAX_TTL_EXCEEDED"
  | "MAX_ACTIVE_DROPBOXES"
  | "MAX_ACTIVE_ROOMS"
  | "MAX_ACTIVE_MATTERS"
  | "MAX_TEMPLATES"
  | "MAX_VERIFIED_CONTACTS"
  | "CUSTOM_BRANDING_REQUIRED"
  | "AUDIT_EXPORT_REQUIRED"
  | "TEAM_PLAN_REQUIRED"
  | "TEAM_SEAT_LIMIT_EXCEEDED"
  | "MAX_BATCH_RECIPIENTS"
  | "MAX_REMINDER_CHECKPOINTS";

export interface EntitlementViolation {
  readonly code: EntitlementDenialCode;
  readonly message: string;
  readonly requiredTier: PlanTier;
  readonly currentTier: PlanTier;
  readonly limit: number | boolean;
  readonly currentUsage?: number;
}

export interface UserUsageSummary {
  readonly activeTransfers: number;
  readonly activeDropboxes: number;
  readonly verifiedContacts: number;
  readonly activeStorageBytes: number;
}

function requiredTierForSize(sizeBytes: number): PlanTier {
  if (sizeBytes <= getPlanLimits("pro").maxTransferSizeBytes) {
    return "pro";
  }
  return "team";
}

function formatMiBOrGiB(bytes: number): string {
  const gib = 1024 * 1024 * 1024;
  if (bytes >= gib) {
    return `${Math.round(bytes / gib)} GB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatTtlDays(seconds: number): string {
  const days = Math.round(seconds / 86_400);
  if (days >= 1) {
    return days === 1 ? "1 day" : `${days} days`;
  }
  const hours = Math.round(seconds / 3600);
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

export function checkTransferInitEntitlement(
  tier: PlanTier,
  params: {
    totalSizeBytes: number;
    ttlSeconds: number;
    burnAfterView: boolean;
    currentActiveTransfers: number;
  },
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);

  if (params.totalSizeBytes > limits.maxTransferSizeBytes) {
    const req = requiredTierForSize(params.totalSizeBytes);
    return {
      code: "MAX_TRANSFER_SIZE",
      message: `Your ${limits.displayName} plan allows transfers up to ${formatMiBOrGiB(limits.maxTransferSizeBytes)}. Upgrade to ${getPlanLimits(req).displayName} for larger transfers.`,
      requiredTier: req,
      currentTier: tier,
      limit: limits.maxTransferSizeBytes,
      currentUsage: params.totalSizeBytes,
    };
  }

  // Plan TTL caps apply uniformly, including Delete-after-viewing links.
  if (params.ttlSeconds > limits.maxTtlSeconds) {
    return {
      code: "MAX_TTL_EXCEEDED",
      message: `Your ${limits.displayName} plan limits link lifetime to ${formatTtlDays(limits.maxTtlSeconds)}. Upgrade to Pro for up to ${formatTtlDays(getPlanLimits("pro").maxTtlSeconds)}.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxTtlSeconds,
      currentUsage: params.ttlSeconds,
    };
  }

  if (
    limits.maxActiveTransfers !== null &&
    params.currentActiveTransfers >= limits.maxActiveTransfers
  ) {
    return {
      code: "MAX_ACTIVE_TRANSFERS",
      message: `Your ${limits.displayName} plan allows up to ${limits.maxActiveTransfers} active outbound links. Upgrade to Pro for unlimited active links.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxActiveTransfers,
      currentUsage: params.currentActiveTransfers,
    };
  }

  return null;
}

export function checkBatchCreateEntitlement(
  tier: PlanTier,
  params: {
    recipientCount: number;
    currentActiveTransfers: number;
    mode: "transfer" | "dropbox_invite";
  },
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);

  if (params.recipientCount > limits.maxBatchRecipients) {
    const req: PlanTier = params.recipientCount <= 25 ? "pro" : "team";
    return {
      code: "MAX_BATCH_RECIPIENTS",
      message: `Your ${limits.displayName} plan allows up to ${limits.maxBatchRecipients} recipients per bulk dispatch. Upgrade to ${getPlanLimits(req).displayName} for larger batches.`,
      requiredTier: req,
      currentTier: tier,
      limit: limits.maxBatchRecipients,
      currentUsage: params.recipientCount,
    };
  }

  if (
    params.mode === "transfer" &&
    limits.maxActiveTransfers !== null &&
    params.currentActiveTransfers + params.recipientCount >
      limits.maxActiveTransfers
  ) {
    return {
      code: "MAX_ACTIVE_TRANSFERS",
      message: `Your ${limits.displayName} plan allows at most ${limits.maxActiveTransfers} active outbound transfers (${params.currentActiveTransfers} active + ${params.recipientCount} requested). Upgrade to Pro for unlimited active transfers.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxActiveTransfers,
      currentUsage: params.currentActiveTransfers + params.recipientCount,
    };
  }

  return null;
}

export function checkDropboxCreateEntitlement(
  tier: PlanTier,
  params: {
    maxSizeBytes: number;
    ttlSeconds: number;
    currentActiveDropboxes: number;
  },
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);

  if (
    limits.maxActiveDropboxes !== null &&
    params.currentActiveDropboxes >= limits.maxActiveDropboxes
  ) {
    return {
      code: "MAX_ACTIVE_DROPBOXES",
      message: `Your ${limits.displayName} plan allows up to ${limits.maxActiveDropboxes} active File Requests. Upgrade to Pro for unlimited File Requests.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxActiveDropboxes,
      currentUsage: params.currentActiveDropboxes,
    };
  }

  if (params.maxSizeBytes > limits.maxTransferSizeBytes) {
    const req = requiredTierForSize(params.maxSizeBytes);
    return {
      code: "MAX_TRANSFER_SIZE",
      message: `Your ${limits.displayName} plan limits File Request size caps to ${formatMiBOrGiB(limits.maxTransferSizeBytes)}. Upgrade to ${getPlanLimits(req).displayName} for larger File Requests.`,
      requiredTier: req,
      currentTier: tier,
      limit: limits.maxTransferSizeBytes,
      currentUsage: params.maxSizeBytes,
    };
  }

  if (params.ttlSeconds > limits.maxTtlSeconds) {
    return {
      code: "MAX_TTL_EXCEEDED",
      message: `Your ${limits.displayName} plan limits File Request lifetime to ${formatTtlDays(limits.maxTtlSeconds)}. Upgrade to Pro for ${formatTtlDays(getPlanLimits("pro").maxTtlSeconds)} File Requests.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxTtlSeconds,
      currentUsage: params.ttlSeconds,
    };
  }

  return null;
}

export function checkDropboxChaseEntitlement(
  tier: PlanTier,
  checkpointCount: number,
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);
  if (checkpointCount > limits.maxReminderCheckpoints) {
    return {
      code: "MAX_REMINDER_CHECKPOINTS",
      message: `Your ${limits.displayName} plan supports ${limits.maxReminderCheckpoints} reminder checkpoint per File Request. Upgrade to Pro for escalating multi-step Automatic Reminders.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxReminderCheckpoints,
      currentUsage: checkpointCount,
    };
  }
  return null;
}

export function checkRoomCreateEntitlement(
  tier: PlanTier,
  params: {
    maxTotalBytes: number;
    ttlSeconds: number;
    maxItems: number;
    currentActiveRooms: number;
  },
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);

  if (
    limits.maxActiveRooms !== null &&
    params.currentActiveRooms >= limits.maxActiveRooms
  ) {
    return {
      code: "MAX_ACTIVE_ROOMS",
      message: `Your ${limits.displayName} plan allows up to ${limits.maxActiveRooms} active Client Rooms. Upgrade to Pro for unlimited Client Rooms.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxActiveRooms,
      currentUsage: params.currentActiveRooms,
    };
  }

  if (params.maxTotalBytes > limits.maxTransferSizeBytes) {
    const req = requiredTierForSize(params.maxTotalBytes);
    return {
      code: "MAX_TRANSFER_SIZE",
      message: `Your ${limits.displayName} plan limits Client Room storage caps to ${formatMiBOrGiB(limits.maxTransferSizeBytes)}. Upgrade to ${getPlanLimits(req).displayName} for larger rooms.`,
      requiredTier: req,
      currentTier: tier,
      limit: limits.maxTransferSizeBytes,
      currentUsage: params.maxTotalBytes,
    };
  }

  if (params.ttlSeconds > limits.maxTtlSeconds) {
    return {
      code: "MAX_TTL_EXCEEDED",
      message: `Your ${limits.displayName} plan limits Client Room lifetime to ${formatTtlDays(limits.maxTtlSeconds)}. Upgrade to Pro for ${formatTtlDays(getPlanLimits("pro").maxTtlSeconds)} Client Rooms.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxTtlSeconds,
      currentUsage: params.ttlSeconds,
    };
  }

  if (params.maxItems > limits.maxRoomItems) {
    return {
      code: "MAX_ACTIVE_ROOMS",
      message: `Your ${limits.displayName} plan limits Client Rooms to ${limits.maxRoomItems} items. Upgrade to Pro for up to 100 items per room.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxRoomItems,
      currentUsage: params.maxItems,
    };
  }

  return null;
}

export function checkMatterCreateEntitlement(
  tier: PlanTier,
  currentActiveMatters: number,
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);
  if (
    limits.maxActiveMatters !== null &&
    currentActiveMatters >= limits.maxActiveMatters
  ) {
    return {
      code: "MAX_ACTIVE_MATTERS",
      message: `Your ${limits.displayName} plan allows up to ${limits.maxActiveMatters} active Client Folders. Upgrade to Pro for unlimited Client Folders.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxActiveMatters,
      currentUsage: currentActiveMatters,
    };
  }
  return null;
}

export function checkTemplateCreateEntitlement(
  tier: PlanTier,
  currentTemplates: number,
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);
  if (
    limits.maxTemplates !== null &&
    currentTemplates >= limits.maxTemplates
  ) {
    return {
      code: "MAX_TEMPLATES",
      message: `Your ${limits.displayName} plan allows up to ${limits.maxTemplates} saved request templates. Upgrade to Pro for unlimited templates.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxTemplates,
      currentUsage: currentTemplates,
    };
  }
  return null;
}

export function checkContactRequestEntitlement(
  tier: PlanTier,
  currentContactsCount: number,
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);
  if (
    limits.maxVerifiedContacts !== null &&
    currentContactsCount >= limits.maxVerifiedContacts
  ) {
    return {
      code: "MAX_VERIFIED_CONTACTS",
      message: `Your ${limits.displayName} plan allows up to ${limits.maxVerifiedContacts} paired or pending contacts. Upgrade to Pro for unlimited verified contacts.`,
      requiredTier: "pro",
      currentTier: tier,
      limit: limits.maxVerifiedContacts,
      currentUsage: currentContactsCount,
    };
  }
  return null;
}

export function checkBrandingUpdateEntitlement(
  tier: PlanTier,
  payload: {
    org_name?: string | null;
    brand_logo_url?: string | null;
    brand_accent_hex?: string | null;
  },
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);
  if (limits.customBranding) {
    return null;
  }

  const settingCustomField =
    (typeof payload.org_name === "string" && payload.org_name.trim().length > 0) ||
    (typeof payload.brand_logo_url === "string" &&
      payload.brand_logo_url.trim().length > 0) ||
    (typeof payload.brand_accent_hex === "string" &&
      payload.brand_accent_hex.trim().length > 0);

  if (settingCustomField) {
    return {
      code: "CUSTOM_BRANDING_REQUIRED",
      message:
        "Custom B2B portal branding (organization name, logo, and accent color) requires Pro or Team.",
      requiredTier: "pro",
      currentTier: tier,
      limit: false,
    };
  }

  return null;
}

export function checkAuditExportEntitlement(
  tier: PlanTier,
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);
  if (!limits.auditExport) {
    return {
      code: "AUDIT_EXPORT_REQUIRED",
      message:
        "Compliance CSV/JSON Audit Log export requires Pro or Team. In-browser activity viewing remains free.",
      requiredTier: "pro",
      currentTier: tier,
      limit: false,
    };
  }
  return null;
}

export function checkOrgCreateEntitlement(
  tier: PlanTier,
): EntitlementViolation | null {
  const limits = getPlanLimits(tier);
  if (limits.teamSeatAllowance <= 1) {
    return {
      code: "TEAM_PLAN_REQUIRED",
      message:
        "Organizations and Team File Requests require the Team plan.",
      requiredTier: "team",
      currentTier: tier,
      limit: limits.teamSeatAllowance,
    };
  }
  return null;
}

export function checkOrgSeatEntitlement(
  ownerTier: PlanTier,
  currentSeatCount: number,
  extraTeamSeats: number = 0,
): EntitlementViolation | null {
  const limits = getPlanLimits(ownerTier);
  if (limits.teamSeatAllowance <= 1) {
    return {
      code: "TEAM_PLAN_REQUIRED",
      message:
        "Inviting organization teammates requires an active Team plan.",
      requiredTier: "team",
      currentTier: ownerTier,
      limit: limits.teamSeatAllowance,
      currentUsage: currentSeatCount,
    };
  }

  const effectiveAllowance = getEffectiveOrgSeatAllowance(
    ownerTier,
    extraTeamSeats,
  );
  if (currentSeatCount >= effectiveAllowance) {
    return {
      code: "TEAM_SEAT_LIMIT_EXCEEDED",
      message: `This organization has reached its ${effectiveAllowance}-seat Team allowance.`,
      requiredTier: "team",
      currentTier: ownerTier,
      limit: effectiveAllowance,
      currentUsage: currentSeatCount,
    };
  }

  return null;
}

export function planUpgradeRequiredResponse(
  violation: EntitlementViolation,
): Response {
  return jsonNoStore(
    {
      error: "PLAN_UPGRADE_REQUIRED",
      code: violation.code,
      message: violation.message,
      required_tier: violation.requiredTier,
      current_tier: violation.currentTier,
      limit: violation.limit,
      ...(violation.currentUsage !== undefined
        ? { current_usage: violation.currentUsage }
        : {}),
    },
    403,
  );
}

interface UsageQueryRow {
  active_transfers: number;
  active_dropboxes: number;
  verified_contacts: number;
  active_storage_bytes: string;
}

export async function getUserUsageSummary(
  userId: string,
): Promise<UserUsageSummary> {
  const res = await query<UsageQueryRow>(
    `SELECT
       (
         SELECT COUNT(*)::int
         FROM transfers
         WHERE sender_id = $1
           AND status IN ('pending', 'active')
           AND expires_at > NOW()
       ) AS active_transfers,
       (
         SELECT COUNT(*)::int
         FROM dropboxes
         WHERE owner_id = $1
           AND status IN ('active', 'paused')
           AND expires_at > NOW()
       ) AS active_dropboxes,
       (
         SELECT COUNT(*)::int
         FROM contacts
         WHERE user_id = $1
           AND status IN ('pending', 'accepted')
       ) AS verified_contacts,
       (
         SELECT COALESCE(SUM(total_size_bytes), 0)::text
         FROM transfers
         WHERE (sender_id = $1 OR recipient_id = $1)
           AND status IN ('pending', 'active')
           AND expires_at > NOW()
           AND storage_purged_at IS NULL
       ) AS active_storage_bytes`,
    [userId],
  );

  const row = res.rows[0];
  return {
    activeTransfers: row?.active_transfers ?? 0,
    activeDropboxes: row?.active_dropboxes ?? 0,
    verifiedContacts: row?.verified_contacts ?? 0,
    activeStorageBytes: Number(row?.active_storage_bytes ?? 0),
  };
}
