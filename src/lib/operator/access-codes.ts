import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { resolveEffectivePlanTier, type PlanTier } from "@/lib/entitlements/plans";
import { OperatorActionError } from "@/lib/operator/service";
import type { SystemSettings } from "@/lib/operator/settings";

export const ACCESS_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{3,31}$/;

export function normalizeAccessCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "-");
}

export function generateRandomAccessCode(prefix = "GW"): string {
  const cleanPrefix = prefix
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
  const suffix = randomBytes(4).toString("hex").toUpperCase();
  return cleanPrefix ? `${cleanPrefix}-${suffix}` : `GW-${suffix}`;
}

export const createAccessCodeSchema = z.object({
  code: z
    .string()
    .transform((v) => normalizeAccessCode(v))
    .refine(
      (v) => ACCESS_CODE_REGEX.test(v),
      "Access code must be 4 to 32 characters (letters, numbers, hyphens, or underscores).",
    ),
  label: z
    .string()
    .trim()
    .min(2, "Label must be at least 2 characters.")
    .max(120, "Label must be 120 characters or fewer."),
  plan_tier: z.enum(["pro", "team"]),
  duration_days: z.coerce
    .number()
    .int("Duration must be a whole number of days.")
    .min(1, "Duration must be at least 1 day.")
    .max(365, "Duration cannot exceed 365 days."),
  max_redemptions: z.coerce
    .number()
    .int("Max redemptions must be a whole number.")
    .min(1, "Max redemptions must be at least 1.")
    .max(10_000, "Max redemptions cannot exceed 10,000."),
  expires_at: z
    .string()
    .nullable()
    .optional()
    .transform((v) => {
      if (!v || !v.trim()) return null;
      const ms = Date.parse(v.trim());
      return Number.isFinite(ms) ? new Date(ms).toISOString() : "INVALID";
    })
    .refine((v) => v !== "INVALID", "Code expiration must be a valid date."),
});

export const redeemAccessCodeSchema = z.object({
  code: z
    .string()
    .transform((v) => normalizeAccessCode(v))
    .refine(
      (v) => ACCESS_CODE_REGEX.test(v),
      "Enter a valid access code (4 to 32 letters/numbers).",
    ),
});

export interface OperatorAccessCodeRedemption {
  readonly user_id: string;
  readonly email: string;
  readonly granted_tier: "pro" | "team";
  readonly expires_at: string;
  readonly redeemed_at: string;
}

export interface OperatorAccessCodeSummary {
  readonly id: string;
  readonly code: string;
  readonly label: string;
  readonly plan_tier: "pro" | "team";
  readonly duration_days: number;
  readonly max_redemptions: number;
  readonly redemption_count: number;
  readonly expires_at: string | null;
  readonly revoked_at: string | null;
  readonly created_at: string;
  readonly source?: "manual" | "signup_auto";
  readonly assigned_user_id?: string | null;
  readonly assigned_user_email?: string | null;
  readonly redemptions?: readonly OperatorAccessCodeRedemption[];
}

export interface OperatorAccessCodeAutoStats {
  readonly total_issued: number;
  readonly total_redeemed: number;
}

export interface OperatorAccessCodesListResult {
  readonly codes: readonly OperatorAccessCodeSummary[];
  readonly migration_required: boolean;
  readonly auto_stats?: OperatorAccessCodeAutoStats;
}

export interface UnclaimedAssignedAccessCode {
  readonly id: string;
  readonly code: string;
  readonly label: string;
  readonly plan_tier: "pro" | "team";
  readonly duration_days: number;
  readonly expires_at: string | null;
  readonly created_at: string;
}

export interface IssuedSignupAccessCode {
  readonly id: string;
  readonly code: string;
  readonly plan_tier: "pro" | "team";
  readonly duration_days: number;
  readonly expires_at: string | null;
}

export type SignupAutoCodeIneligibleReason =
  | "master_switch_off"
  | "feature_disabled"
  | "org_invite_skipped"
  | "not_beta_signup"
  | "domain_not_allowed"
  | "max_issued_reached";

export function evaluateSignupAutoCodeEligibility(params: {
  settings: Pick<
    SystemSettings,
    | "accessCodesEnabled"
    | "signupAutoCodeEnabled"
    | "signupAutoCodeAudience"
    | "signupAutoCodeAllowedDomains"
    | "signupAutoCodeSkipOrgInvites"
  >;
  email: string;
  signedUpDuringBeta: boolean;
  joinedOrganization: boolean;
}):
  | { readonly eligible: true }
  | { readonly eligible: false; readonly reason: SignupAutoCodeIneligibleReason } {
  const { settings, email, signedUpDuringBeta, joinedOrganization } = params;

  if (!settings.accessCodesEnabled) {
    return { eligible: false, reason: "master_switch_off" };
  }
  if (!settings.signupAutoCodeEnabled) {
    return { eligible: false, reason: "feature_disabled" };
  }
  if (settings.signupAutoCodeSkipOrgInvites && joinedOrganization) {
    return { eligible: false, reason: "org_invite_skipped" };
  }
  if (settings.signupAutoCodeAudience === "beta_only") {
    if (!signedUpDuringBeta) {
      return { eligible: false, reason: "not_beta_signup" };
    }
    return { eligible: true };
  }
  if (settings.signupAutoCodeAudience === "allowed_domains") {
    const atIdx = email.lastIndexOf("@");
    const domain =
      atIdx >= 0 ? email.slice(atIdx + 1).trim().toLowerCase() : "";
    const allowed = new Set(
      settings.signupAutoCodeAllowedDomains.map((d) =>
        d.trim().toLowerCase().replace(/^@+/, ""),
      ),
    );
    if (!domain || !allowed.has(domain)) {
      return { eligible: false, reason: "domain_not_allowed" };
    }
    return { eligible: true };
  }
  return { eligible: true };
}

function isMissingColumnError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { code?: unknown }).code === "42703";
}

export interface AccessCodeRedemptionResult {
  readonly code: string;
  readonly label: string;
  readonly granted_tier: "pro" | "team";
  readonly effective_plan_tier: PlanTier;
  readonly expires_at: string;
  readonly user_email: string;
}

function isMissingRelationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { code?: unknown }).code === "42P01";
}

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { code?: unknown }).code === "23505";
}

export async function listOperatorAccessCodes(): Promise<OperatorAccessCodesListResult> {
  try {
    let rows: Array<{
      id: string;
      code: string;
      label: string;
      plan_tier: "pro" | "team";
      duration_days: number;
      max_redemptions: number;
      redemption_count: number;
      expires_at: Date | null;
      revoked_at: Date | null;
      created_at: Date;
      source?: "manual" | "signup_auto";
      assigned_user_id?: string | null;
      assigned_user_email?: string | null;
    }> = [];
    let autoStats: OperatorAccessCodeAutoStats = {
      total_issued: 0,
      total_redeemed: 0,
    };

    try {
      const [res, statsRes] = await Promise.all([
        query<{
          id: string;
          code: string;
          label: string;
          plan_tier: "pro" | "team";
          duration_days: number;
          max_redemptions: number;
          redemption_count: number;
          expires_at: Date | null;
          revoked_at: Date | null;
          created_at: Date;
          source: "manual" | "signup_auto";
          assigned_user_id: string | null;
          assigned_user_email: string | null;
        }>(
          `SELECT
             c.id,
             c.code,
             c.label,
             c.plan_tier,
             c.duration_days,
             c.max_redemptions,
             c.redemption_count,
             c.expires_at,
             c.revoked_at,
             c.created_at,
             c.source,
             c.assigned_user_id,
             u.email AS assigned_user_email
           FROM operator_access_codes c
           LEFT JOIN users u ON u.id = c.assigned_user_id
           ORDER BY c.created_at DESC
           LIMIT 200`,
        ),
        query<{ total_issued: number; total_redeemed: number }>(
          `SELECT
             COUNT(*)::int AS total_issued,
             COUNT(*) FILTER (WHERE redemption_count > 0)::int AS total_redeemed
           FROM operator_access_codes
           WHERE source = 'signup_auto'`,
        ),
      ]);
      rows = res.rows;
      autoStats = {
        total_issued: statsRes.rows[0]?.total_issued ?? 0,
        total_redeemed: statsRes.rows[0]?.total_redeemed ?? 0,
      };
    } catch (err) {
      if (!isMissingColumnError(err)) {
        throw err;
      }
      const fallbackRes = await query<{
        id: string;
        code: string;
        label: string;
        plan_tier: "pro" | "team";
        duration_days: number;
        max_redemptions: number;
        redemption_count: number;
        expires_at: Date | null;
        revoked_at: Date | null;
        created_at: Date;
      }>(
        `SELECT
           id,
           code,
           label,
           plan_tier,
           duration_days,
           max_redemptions,
           redemption_count,
           expires_at,
           revoked_at,
           created_at
         FROM operator_access_codes
         ORDER BY created_at DESC
         LIMIT 100`,
      );
      rows = fallbackRes.rows;
    }

    const codeIds = rows.map((r) => r.id);
    const redemptionsByCodeId = new Map<string, OperatorAccessCodeRedemption[]>();
    if (codeIds.length > 0) {
      const redRes = await query<{
        code_id: string;
        user_id: string;
        email: string;
        granted_tier: "pro" | "team";
        expires_at: Date;
        redeemed_at: Date;
      }>(
        `SELECT
           r.code_id,
           r.user_id,
           u.email,
           r.granted_tier,
           r.expires_at,
           r.redeemed_at
         FROM operator_access_code_redemptions r
         JOIN users u ON u.id = r.user_id
         WHERE r.code_id = ANY($1::uuid[])
         ORDER BY r.redeemed_at DESC
         LIMIT 500`,
        [codeIds],
      ).catch(() => ({ rows: [] }));
      for (const rr of redRes.rows) {
        const list = redemptionsByCodeId.get(rr.code_id) ?? [];
        list.push({
          user_id: rr.user_id,
          email: rr.email,
          granted_tier: rr.granted_tier,
          expires_at:
            rr.expires_at instanceof Date
              ? rr.expires_at.toISOString()
              : String(rr.expires_at),
          redeemed_at:
            rr.redeemed_at instanceof Date
              ? rr.redeemed_at.toISOString()
              : String(rr.redeemed_at),
        });
        redemptionsByCodeId.set(rr.code_id, list);
      }
    }

    return {
      codes: rows.map((r) => ({
        id: r.id,
        code: r.code,
        label: r.label,
        plan_tier: r.plan_tier,
        duration_days: r.duration_days,
        max_redemptions: r.max_redemptions,
        redemption_count: r.redemption_count,
        expires_at: r.expires_at ? r.expires_at.toISOString() : null,
        revoked_at: r.revoked_at ? r.revoked_at.toISOString() : null,
        created_at: r.created_at.toISOString(),
        source: r.source ?? "manual",
        assigned_user_id: r.assigned_user_id ?? null,
        assigned_user_email: r.assigned_user_email ?? null,
        redemptions: redemptionsByCodeId.get(r.id) ?? [],
      })),
      migration_required: false,
      auto_stats: autoStats,
    };
  } catch (err) {
    if (isMissingRelationError(err)) {
      return {
        codes: [],
        migration_required: true,
        auto_stats: { total_issued: 0, total_redeemed: 0 },
      };
    }
    throw err;
  }
}

/**
 * Automatically issues a single-use, user-ID-locked access code for a newly registered user
 * when both the master access-code switch and the auto-signup rule are enabled.
 * Returns `null` if ineligible, cap reached, or migration `0050` has not yet been applied.
 */
export async function issueSignupAccessCodeForUser(params: {
  userId: string;
  email: string;
  signedUpDuringBeta: boolean;
  joinedOrganization: boolean;
  settings: SystemSettings;
}): Promise<IssuedSignupAccessCode | null> {
  const eligibility = evaluateSignupAutoCodeEligibility({
    settings: params.settings,
    email: params.email,
    signedUpDuringBeta: params.signedUpDuringBeta,
    joinedOrganization: params.joinedOrganization,
  });
  if (!eligibility.eligible) {
    return null;
  }

  const { settings, userId } = params;
  const planTier = settings.signupAutoCodeTier;
  const durationDays = Math.max(
    1,
    Math.min(365, Math.trunc(settings.signupAutoCodeDurationDays)),
  );
  const claimWindowDays = settings.signupAutoCodeClaimWindowDays;
  const maxIssued = settings.signupAutoCodeMaxIssued;
  const expiresAtIso =
    typeof claimWindowDays === "number" && claimWindowDays > 0
      ? new Date(Date.now() + claimWindowDays * 86_400_000).toISOString()
      : null;
  const label = `Auto signup (${planTier === "team" ? "Team" : "Pro"} · ${durationDays}d)`;

  try {
    return await withTransaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext('gateward:signup_auto_code'))`,
      );

      if (typeof maxIssued === "number" && maxIssued > 0) {
        const countRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM operator_access_codes
           WHERE source = 'signup_auto'`,
        );
        if ((countRes.rows[0]?.cnt ?? 0) >= maxIssued) {
          return null;
        }
      }

      const existingRes = await client.query<{
        id: string;
        code: string;
        plan_tier: "pro" | "team";
        duration_days: number;
        expires_at: Date | null;
      }>(
        `SELECT id, code, plan_tier, duration_days, expires_at
         FROM operator_access_codes
         WHERE source = 'signup_auto'
           AND assigned_user_id = $1
         LIMIT 1`,
        [userId],
      );
      const already = existingRes.rows[0];
      if (already) {
        return {
          id: already.id,
          code: already.code,
          plan_tier: already.plan_tier,
          duration_days: already.duration_days,
          expires_at: already.expires_at ? already.expires_at.toISOString() : null,
        };
      }

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidateCode = generateRandomAccessCode(
          settings.signupAutoCodePrefix,
        );
        const inserted = await client
          .query<{
            id: string;
            code: string;
            plan_tier: "pro" | "team";
            duration_days: number;
            expires_at: Date | null;
          }>(
            `INSERT INTO operator_access_codes (
               id,
               code,
               label,
               plan_tier,
               duration_days,
               max_redemptions,
               expires_at,
               source,
               assigned_user_id
             )
             VALUES ($1, $2, $3, $4, $5, 1, $6::timestamptz, 'signup_auto', $7)
             RETURNING id, code, plan_tier, duration_days, expires_at`,
            [
              randomUUID(),
              candidateCode,
              label,
              planTier,
              durationDays,
              expiresAtIso,
              userId,
            ],
          )
          .catch((err: unknown) => {
            if (isUniqueViolation(err)) {
              return null;
            }
            throw err;
          });

        const row = inserted?.rows[0];
        if (row) {
          return {
            id: row.id,
            code: row.code,
            plan_tier: row.plan_tier,
            duration_days: row.duration_days,
            expires_at: row.expires_at ? row.expires_at.toISOString() : null,
          };
        }
      }

      return null;
    });
  } catch (err) {
    if (isMissingRelationError(err) || isMissingColumnError(err)) {
      return null;
    }
    throw err;
  }
}

export async function listUnclaimedAssignedAccessCodesForUser(
  userId: string,
): Promise<readonly UnclaimedAssignedAccessCode[]> {
  try {
    const res = await query<{
      id: string;
      code: string;
      label: string;
      plan_tier: "pro" | "team";
      duration_days: number;
      expires_at: Date | null;
      created_at: Date;
    }>(
      `SELECT id, code, label, plan_tier, duration_days, expires_at, created_at
       FROM operator_access_codes
       WHERE assigned_user_id = $1
         AND revoked_at IS NULL
         AND redemption_count < max_redemptions
         AND (expires_at IS NULL OR expires_at > NOW())
       ORDER BY created_at DESC
       LIMIT 5`,
      [userId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      code: r.code,
      label: r.label,
      plan_tier: r.plan_tier,
      duration_days: r.duration_days,
      expires_at: r.expires_at ? r.expires_at.toISOString() : null,
      created_at: r.created_at.toISOString(),
    }));
  } catch (err) {
    if (isMissingRelationError(err) || isMissingColumnError(err)) {
      return [];
    }
    throw err;
  }
}

export async function createOperatorAccessCode(params: {
  code: string;
  label: string;
  planTier: "pro" | "team";
  durationDays: number;
  maxRedemptions: number;
  expiresAt: string | null;
  operatorUserId: string;
  ipHash: string;
}): Promise<OperatorAccessCodeSummary> {
  try {
    return await withTransaction(async (client) => {
      const id = randomUUID();
      const inserted = await client.query<{
        id: string;
        code: string;
        label: string;
        plan_tier: "pro" | "team";
        duration_days: number;
        max_redemptions: number;
        redemption_count: number;
        expires_at: Date | null;
        revoked_at: Date | null;
        created_at: Date;
      }>(
        `INSERT INTO operator_access_codes (
           id,
           code,
           label,
           plan_tier,
           duration_days,
           max_redemptions,
           expires_at,
           created_by_user_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8)
         RETURNING
           id,
           code,
           label,
           plan_tier,
           duration_days,
           max_redemptions,
           redemption_count,
           expires_at,
           revoked_at,
           created_at`,
        [
          id,
          params.code,
          params.label,
          params.planTier,
          params.durationDays,
          params.maxRedemptions,
          params.expiresAt,
          params.operatorUserId,
        ],
      );

      const row = inserted.rows[0]!;
      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: params.operatorUserId,
        actorUserId: params.operatorUserId,
        eventType: "operator.settings_updated",
        targetId: row.id,
        metadata: {
          action: "access_code_created",
          code: row.code,
          plan_tier: row.plan_tier,
          duration_days: row.duration_days,
          max_redemptions: row.max_redemptions,
        },
        ipHash: params.ipHash,
      });

      return {
        id: row.id,
        code: row.code,
        label: row.label,
        plan_tier: row.plan_tier,
        duration_days: row.duration_days,
        max_redemptions: row.max_redemptions,
        redemption_count: row.redemption_count,
        expires_at: row.expires_at ? row.expires_at.toISOString() : null,
        revoked_at: row.revoked_at ? row.revoked_at.toISOString() : null,
        created_at: row.created_at.toISOString(),
      };
    });
  } catch (err) {
    if (isMissingRelationError(err)) {
      throw new OperatorActionError(
        503,
        "Run database migration 0046_sentinel_feedback_and_access_codes.sql first.",
      );
    }
    if (isUniqueViolation(err)) {
      throw new OperatorActionError(
        409,
        `Access code "${params.code}" already exists. Choose a different code.`,
      );
    }
    throw err;
  }
}

export async function revokeOperatorAccessCode(params: {
  codeId: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<OperatorAccessCodeSummary> {
  try {
    return await withTransaction(async (client) => {
      const updated = await client.query<{
        id: string;
        code: string;
        label: string;
        plan_tier: "pro" | "team";
        duration_days: number;
        max_redemptions: number;
        redemption_count: number;
        expires_at: Date | null;
        revoked_at: Date | null;
        created_at: Date;
      }>(
        `UPDATE operator_access_codes
         SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE id = $1
         RETURNING
           id,
           code,
           label,
           plan_tier,
           duration_days,
           max_redemptions,
           redemption_count,
           expires_at,
           revoked_at,
           created_at`,
        [params.codeId],
      );

      const row = updated.rows[0];
      if (!row) {
        throw new OperatorActionError(404, "Access code not found.");
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: params.operatorUserId,
        actorUserId: params.operatorUserId,
        eventType: "operator.settings_updated",
        targetId: row.id,
        metadata: {
          action: "access_code_revoked",
          code: row.code,
        },
        ipHash: params.ipHash,
      });

      return {
        id: row.id,
        code: row.code,
        label: row.label,
        plan_tier: row.plan_tier,
        duration_days: row.duration_days,
        max_redemptions: row.max_redemptions,
        redemption_count: row.redemption_count,
        expires_at: row.expires_at ? row.expires_at.toISOString() : null,
        revoked_at: row.revoked_at ? row.revoked_at.toISOString() : null,
        created_at: row.created_at.toISOString(),
      };
    });
  } catch (err) {
    if (isMissingRelationError(err)) {
      throw new OperatorActionError(
        503,
        "Run database migration 0046_sentinel_feedback_and_access_codes.sql first.",
      );
    }
    throw err;
  }
}

export async function redeemAccessCodeForUser(params: {
  code: string;
  userId: string;
  ipHash: string;
}): Promise<AccessCodeRedemptionResult> {
  const normalizedCode = normalizeAccessCode(params.code);

  try {
    return await withTransaction(async (client) => {
      const codeRes = await client.query<{
        id: string;
        code: string;
        label: string;
        plan_tier: "pro" | "team";
        duration_days: number;
        max_redemptions: number;
        redemption_count: number;
        expires_at: Date | null;
        revoked_at: Date | null;
        assigned_user_id: string | null;
      }>(
        `SELECT
           id,
           code,
           label,
           plan_tier,
           duration_days,
           max_redemptions,
           redemption_count,
           expires_at,
           revoked_at,
           assigned_user_id
         FROM operator_access_codes
         WHERE code = $1
         FOR UPDATE`,
        [normalizedCode],
      );

      const codeRow = codeRes.rows[0];
      if (!codeRow || codeRow.revoked_at !== null) {
        throw new OperatorActionError(404, "This access code is invalid or no longer active.");
      }

      if (
        codeRow.assigned_user_id != null &&
        codeRow.assigned_user_id !== params.userId
      ) {
        throw new OperatorActionError(
          403,
          "This access code is locked to a different Gateward account.",
        );
      }

      if (codeRow.expires_at && codeRow.expires_at.getTime() <= Date.now()) {
        throw new OperatorActionError(400, "This access code has expired.");
      }

      if (codeRow.redemption_count >= codeRow.max_redemptions) {
        throw new OperatorActionError(
          400,
          "This access code has reached its redemption limit.",
        );
      }

      const existingRedemption = await client.query<{ id: string }>(
        `SELECT id
         FROM operator_access_code_redemptions
         WHERE code_id = $1 AND user_id = $2
         LIMIT 1`,
        [codeRow.id, params.userId],
      );
      if (existingRedemption.rows.length > 0) {
        throw new OperatorActionError(
          409,
          "You have already redeemed this access code on your account.",
        );
      }

      const userRes = await client.query<{
        id: string;
        email: string;
        plan_tier: string;
        plan_override_tier: string | null;
        plan_override_expires_at: Date | null;
      }>(
        `SELECT id, email, plan_tier, plan_override_tier, plan_override_expires_at
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [params.userId],
      );
      const userRow = userRes.rows[0];
      if (!userRow) {
        throw new OperatorActionError(404, "Account not found.");
      }

      const TIER_RANK: Record<string, number> = { free: 0, pro: 1, team: 2 };
      const grantRank = TIER_RANK[codeRow.plan_tier] ?? 0;
      const paidRank = TIER_RANK[userRow.plan_tier] ?? 0;
      if (paidRank >= grantRank) {
        throw new OperatorActionError(
          409,
          "Your account already includes this plan tier or higher.",
        );
      }

      const grantExpiresAt = new Date(
        Date.now() + codeRow.duration_days * 86_400_000,
      );

      if (userRow.plan_override_tier) {
        const overrideRank = TIER_RANK[userRow.plan_override_tier] ?? 0;
        const overrideActive =
          userRow.plan_override_expires_at === null ||
          userRow.plan_override_expires_at.getTime() > Date.now();
        if (overrideActive) {
          if (overrideRank > grantRank) {
            throw new OperatorActionError(
              409,
              "Your account already has an active higher-tier plan grant.",
            );
          }
          if (
            overrideRank === grantRank &&
            (userRow.plan_override_expires_at === null ||
              userRow.plan_override_expires_at.getTime() >=
                grantExpiresAt.getTime())
          ) {
            throw new OperatorActionError(
              409,
              "Your account already has an equal or longer plan grant for this tier.",
            );
          }
        }
      }

      await client.query(
        `INSERT INTO operator_access_code_redemptions (
           id,
           code_id,
           user_id,
           granted_tier,
           expires_at
         )
         VALUES ($1, $2, $3, $4, $5::timestamptz)`,
        [randomUUID(), codeRow.id, params.userId, codeRow.plan_tier, grantExpiresAt],
      );

      await client.query(
        `UPDATE operator_access_codes
         SET redemption_count = redemption_count + 1
         WHERE id = $1`,
        [codeRow.id],
      );

      const note = `Partner / beta access code: ${codeRow.code}`;
      const updatedUser = await client.query<{
        email: string;
        plan_tier: string;
        plan_override_tier: string | null;
        plan_override_expires_at: Date | null;
      }>(
        `UPDATE users
         SET plan_override_tier = $2,
             plan_override_expires_at = $3::timestamptz,
             plan_override_note = $4,
             updated_at = NOW()
         WHERE id = $1
         RETURNING email, plan_tier, plan_override_tier, plan_override_expires_at`,
        [params.userId, codeRow.plan_tier, grantExpiresAt, note],
      );

      const finalUser = updatedUser.rows[0]!;
      const effectiveTier = resolveEffectivePlanTier(
        finalUser.plan_tier,
        finalUser.plan_override_tier,
        finalUser.plan_override_expires_at,
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: params.userId,
        actorUserId: params.userId,
        eventType: "billing.plan_changed",
        targetId: codeRow.id,
        metadata: {
          action: "access_code_redeemed",
          code: codeRow.code,
          granted_tier: codeRow.plan_tier,
          duration_days: codeRow.duration_days,
        },
        ipHash: params.ipHash,
      });

      return {
        code: codeRow.code,
        label: codeRow.label,
        granted_tier: codeRow.plan_tier,
        effective_plan_tier: effectiveTier,
        expires_at: grantExpiresAt.toISOString(),
        user_email: finalUser.email,
      };
    });
  } catch (err) {
    if (isMissingRelationError(err)) {
      throw new OperatorActionError(
        503,
        "Partner access code redemption is temporarily unavailable.",
      );
    }
    throw err;
  }
}
