import { z } from "zod";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export interface OrgSecurityPolicy {
  readonly organizationId: string;
  readonly requirePin: boolean;
  readonly requireSplitKeyEmail: boolean;
  readonly forceBurnAfterView: boolean;
  readonly enforceWatermarkPreview?: boolean;
  readonly requireMemberMfa?: boolean;
  readonly maxTtlSeconds: number | null;
  readonly allowedRecipientDomains: string[];
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
}

export interface EffectiveOrgPolicy {
  readonly organizationIds: string[];
  readonly requirePin: boolean;
  readonly requireSplitKeyEmail: boolean;
  readonly forceBurnAfterView: boolean;
  readonly enforceWatermarkPreview?: boolean;
  readonly requireMemberMfa?: boolean;
  readonly maxTtlSeconds: number | null;
  // `null` = unrestricted; `[]` = disjoint intersection blocking all domains.
  readonly allowedRecipientDomains: string[] | null;
}

export type PolicyRuleName =
  | "require_pin"
  | "require_split_key_email"
  | "force_burn_after_view"
  | "enforce_watermark_preview"
  | "require_member_mfa"
  | "max_ttl_seconds"
  | "allowed_recipient_domains";

export interface PolicyViolation {
  readonly rule: PolicyRuleName;
  readonly organizationId: string | null;
  readonly error: string;
}

export type PolicyEvaluationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly violation: PolicyViolation };

export const MAX_POLICY_RECIPIENT_DOMAINS = 25;
const DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const updateOrgPolicySchema = z.object({
  require_pin: z.boolean(),
  require_split_key_email: z.boolean(),
  force_burn_after_view: z.boolean(),
  enforce_watermark_preview: z.boolean().optional().default(false),
  require_member_mfa: z.boolean().optional().default(false),
  max_ttl_seconds: z
    .number()
    .int()
    .min(300, "Policy max TTL must be at least 300 seconds.")
    .max(2_592_000, "Policy max TTL cannot exceed 2,592,000 seconds (30 days).")
    .nullable(),
  allowed_recipient_domains: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(
          DOMAIN_REGEX,
          "Allowed recipient domains must be valid DNS domain names (e.g. acme.com).",
        ),
    )
    .max(
      MAX_POLICY_RECIPIENT_DOMAINS,
      `At most ${MAX_POLICY_RECIPIENT_DOMAINS} recipient domains may be specified.`,
    )
    .transform((domains) => Array.from(new Set(domains))),
});

interface OrgPolicyDbRow {
  organization_id: string;
  require_pin: boolean;
  require_split_key_email: boolean;
  force_burn_after_view: boolean;
  enforce_watermark_preview: boolean;
  require_member_mfa: boolean;
  max_ttl_seconds: number | null;
  allowed_recipient_domains: string[] | null;
  updated_by: string | null;
  updated_at: Date;
}

export function createDefaultOrgPolicy(organizationId: string): OrgSecurityPolicy {
  return {
    organizationId,
    requirePin: false,
    requireSplitKeyEmail: false,
    forceBurnAfterView: false,
    enforceWatermarkPreview: false,
    requireMemberMfa: false,
    maxTtlSeconds: null,
    allowedRecipientDomains: [],
    updatedBy: null,
    updatedAt: null,
  };
}

function mapPolicyRow(row: OrgPolicyDbRow): OrgSecurityPolicy {
  return {
    organizationId: row.organization_id,
    requirePin: row.require_pin,
    requireSplitKeyEmail: row.require_split_key_email,
    forceBurnAfterView: row.force_burn_after_view,
    enforceWatermarkPreview: row.enforce_watermark_preview,
    requireMemberMfa: row.require_member_mfa,
    maxTtlSeconds: row.max_ttl_seconds,
    allowedRecipientDomains: row.allowed_recipient_domains ?? [],
    updatedBy: row.updated_by,
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Merges one or more active organization security policies into a single strictest
 * effective policy (`allowedRecipientDomains === null` = unrestricted; `[]` = disjoint block-all).
 */
export function mergeEffectiveOrgPolicies(
  policies: readonly OrgSecurityPolicy[],
): EffectiveOrgPolicy {
  if (policies.length === 0) {
    return {
      organizationIds: [],
      requirePin: false,
      requireSplitKeyEmail: false,
      forceBurnAfterView: false,
      enforceWatermarkPreview: false,
      requireMemberMfa: false,
      maxTtlSeconds: null,
      allowedRecipientDomains: null,
    };
  }

  let requirePin = false;
  let requireSplitKeyEmail = false;
  let forceBurnAfterView = false;
  let enforceWatermarkPreview = false;
  let requireMemberMfa = false;
  let maxTtlSeconds: number | null = null;
  let allowedDomains: string[] | null = null;

  for (const policy of policies) {
    if (policy.requirePin) requirePin = true;
    if (policy.requireSplitKeyEmail) requireSplitKeyEmail = true;
    if (policy.forceBurnAfterView) forceBurnAfterView = true;
    if (policy.enforceWatermarkPreview) enforceWatermarkPreview = true;
    if (policy.requireMemberMfa) requireMemberMfa = true;

    if (policy.maxTtlSeconds !== null) {
      maxTtlSeconds =
        maxTtlSeconds === null
          ? policy.maxTtlSeconds
          : Math.min(maxTtlSeconds, policy.maxTtlSeconds);
    }

    if (policy.allowedRecipientDomains.length > 0) {
      const normalized = policy.allowedRecipientDomains.map((d) =>
        d.toLowerCase(),
      );
      if (allowedDomains === null) {
        allowedDomains = Array.from(new Set(normalized));
      } else {
        const nextSet = new Set(normalized);
        allowedDomains = allowedDomains.filter((d) => nextSet.has(d));
      }
    }
  }

  return {
    organizationIds: policies.map((p) => p.organizationId),
    requirePin,
    requireSplitKeyEmail,
    forceBurnAfterView,
    enforceWatermarkPreview,
    requireMemberMfa,
    maxTtlSeconds,
    allowedRecipientDomains: allowedDomains,
  };
}

export function evaluateRecipientDomainAgainstPolicy(
  policy: EffectiveOrgPolicy,
  recipientEmail: string,
): PolicyEvaluationResult {
  if (policy.allowedRecipientDomains === null) {
    return { ok: true };
  }

  const orgRef =
    policy.organizationIds.length === 1 ? policy.organizationIds[0]! : null;

  if (policy.allowedRecipientDomains.length === 0) {
    return {
      ok: false,
      violation: {
        rule: "allowed_recipient_domains",
        organizationId: orgRef,
        error:
          "Conflicting organization domain allowlists leave no permitted recipient domains.",
      },
    };
  }

  const atIdx = recipientEmail.lastIndexOf("@");
  const domain =
    atIdx !== -1 ? recipientEmail.slice(atIdx + 1).toLowerCase() : "";
  if (!domain || !policy.allowedRecipientDomains.includes(domain)) {
    return {
      ok: false,
      violation: {
        rule: "allowed_recipient_domains",
        organizationId: orgRef,
        error: `Recipient domain '${domain || "unknown"}' is not permitted by organization security policy.`,
      },
    };
  }

  return { ok: true };
}

export function evaluateTransferAgainstPolicy(
  policy: EffectiveOrgPolicy,
  input: {
    hasPin: boolean;
    deliveryMode: "magic_link" | "split_key_email";
    burnAfterView: boolean;
    maxDownloads?: number | null;
    ttlSeconds: number;
    recipientEmail?: string | null;
    watermarkPreview?: boolean;
  },
): PolicyEvaluationResult {
  const orgRef =
    policy.organizationIds.length === 1 ? policy.organizationIds[0]! : null;

  if (policy.requirePin && !input.hasPin) {
    return {
      ok: false,
      violation: {
        rule: "require_pin",
        organizationId: orgRef,
        error: "Organization security policy requires a 2FA PIN on outbound transfers.",
      },
    };
  }

  if (
    policy.requireSplitKeyEmail &&
    input.deliveryMode !== "split_key_email"
  ) {
    return {
      ok: false,
      violation: {
        rule: "require_split_key_email",
        organizationId: orgRef,
        error:
          "Organization security policy requires Split-Key Email delivery with recipient OTP.",
      },
    };
  }

  if (
    policy.forceBurnAfterView &&
    (!input.burnAfterView ||
      (input.maxDownloads !== undefined && input.maxDownloads !== 1))
  ) {
    return {
      ok: false,
      violation: {
        rule: "force_burn_after_view",
        organizationId: orgRef,
        error:
          "Organization security policy requires Burn After Viewing on outbound transfers.",
      },
    };
  }

  if (policy.enforceWatermarkPreview && !input.watermarkPreview) {
    return {
      ok: false,
      violation: {
        rule: "enforce_watermark_preview",
        organizationId: orgRef,
        error:
          "Organization security policy requires watermarked RAM previews on outbound transfers.",
      },
    };
  }

  if (
    policy.maxTtlSeconds !== null &&
    input.ttlSeconds > policy.maxTtlSeconds
  ) {
    return {
      ok: false,
      violation: {
        rule: "max_ttl_seconds",
        organizationId: orgRef,
        error: `Organization security policy caps transfer lifetime at ${policy.maxTtlSeconds} seconds.`,
      },
    };
  }

  if (policy.allowedRecipientDomains !== null) {
    if (policy.allowedRecipientDomains.length === 0) {
      return {
        ok: false,
        violation: {
          rule: "allowed_recipient_domains",
          organizationId: orgRef,
          error:
            "Conflicting organization domain allowlists leave no permitted recipient domains.",
        },
      };
    }

    if (input.deliveryMode !== "split_key_email" || !input.recipientEmail) {
      return {
        ok: false,
        violation: {
          rule: "allowed_recipient_domains",
          organizationId: orgRef,
          error:
            "Organization recipient domain restrictions require Split-Key Email delivery.",
        },
      };
    }

    const domainCheck = evaluateRecipientDomainAgainstPolicy(
      policy,
      input.recipientEmail,
    );
    if (!domainCheck.ok) {
      return domainCheck;
    }
  }

  return { ok: true };
}

export function evaluateDropboxAgainstPolicy(
  policy: OrgSecurityPolicy,
  ttlSeconds: number,
): PolicyEvaluationResult {
  if (policy.maxTtlSeconds !== null && ttlSeconds > policy.maxTtlSeconds) {
    return {
      ok: false,
      violation: {
        rule: "max_ttl_seconds",
        organizationId: policy.organizationId,
        error: `Organization security policy caps team dropbox lifetime at ${policy.maxTtlSeconds} seconds.`,
      },
    };
  }
  return { ok: true };
}

export function evaluateRoomAgainstPolicy(
  policy: EffectiveOrgPolicy,
  input: {
    hasPin: boolean;
    ttlSeconds: number;
  },
): PolicyEvaluationResult {
  const orgRef =
    policy.organizationIds.length === 1 ? policy.organizationIds[0]! : null;

  if (policy.requirePin && !input.hasPin) {
    return {
      ok: false,
      violation: {
        rule: "require_pin",
        organizationId: orgRef,
        error:
          "Organization security policy requires a 2FA PIN on client exchange rooms.",
      },
    };
  }

  if (
    policy.maxTtlSeconds !== null &&
    input.ttlSeconds > policy.maxTtlSeconds
  ) {
    return {
      ok: false,
      violation: {
        rule: "max_ttl_seconds",
        organizationId: orgRef,
        error: `Organization security policy caps exchange room lifetime at ${policy.maxTtlSeconds} seconds.`,
      },
    };
  }

  return { ok: true };
}

export async function getOrgPolicy(
  organizationId: string,
): Promise<OrgSecurityPolicy> {
  const res = await query<OrgPolicyDbRow>(
    `SELECT
       organization_id,
       require_pin,
       require_split_key_email,
       force_burn_after_view,
       enforce_watermark_preview,
       require_member_mfa,
       max_ttl_seconds,
       allowed_recipient_domains,
       updated_by,
       updated_at
     FROM org_policies
     WHERE organization_id = $1
     LIMIT 1`,
    [organizationId],
  );
  return res.rows[0]
    ? mapPolicyRow(res.rows[0])
    : createDefaultOrgPolicy(organizationId);
}

/**
 * Loads the effective security policy for outbound transfer initialization.
 * When `explicitOrganizationId` is provided, loads that org's policy; otherwise merges all active org policies for `userId`.
 */
export async function loadEffectiveTransferPolicyForUser(
  userId: string,
  explicitOrganizationId?: string | null,
): Promise<EffectiveOrgPolicy> {
  if (explicitOrganizationId) {
    const policy = await getOrgPolicy(explicitOrganizationId);
    return mergeEffectiveOrgPolicies([policy]);
  }

  const res = await query<OrgPolicyDbRow>(
    `SELECT
       op.organization_id,
       op.require_pin,
       op.require_split_key_email,
       op.force_burn_after_view,
       op.enforce_watermark_preview,
       op.require_member_mfa,
       op.max_ttl_seconds,
       op.allowed_recipient_domains,
       op.updated_by,
       op.updated_at
     FROM organization_members om
     JOIN org_policies op ON op.organization_id = om.organization_id
     WHERE om.user_id = $1
       AND om.status = 'active'`,
    [userId],
  );

  return mergeEffectiveOrgPolicies(res.rows.map(mapPolicyRow));
}

export function policyViolationResponse(violation: PolicyViolation): Response {
  return jsonNoStore(
    {
      error: violation.error,
      code: "ORG_POLICY_VIOLATION",
      rule: violation.rule,
      organization_id: violation.organizationId,
    },
    403,
  );
}
