import { z } from "zod";
import { stripFragmentKeysFromText } from "@/lib/abuse/validation";
import { PLAN_TIERS, type PlanTier } from "@/lib/entitlements/plans";

export const SENTINEL_WINDOW_MINUTES = [5, 15, 30, 60, 1440] as const;
export type SentinelWindowMinutes = (typeof SENTINEL_WINDOW_MINUTES)[number];

export const SENTINEL_SEVERITIES = [
  "info",
  "low",
  "medium",
  "high",
  "critical",
] as const;
export type SentinelSeverity = (typeof SENTINEL_SEVERITIES)[number];

export const SENTINEL_RULE_DOMAINS = [
  "auth",
  "transfer",
  "abuse",
  "quota",
  "network",
] as const;
export type SentinelRuleDomain = (typeof SENTINEL_RULE_DOMAINS)[number];

export const SENTINEL_RULE_MODES = ["off", "shadow", "enforce"] as const;
export type SentinelRuleMode = (typeof SENTINEL_RULE_MODES)[number];

export const SENTINEL_CONTAINMENT_ACTIONS = [
  "pow_step_up",
  "rate_limit_tighten",
  "upload_cooldown",
  "link_creation_pause",
  "guest_access_throttle",
] as const;
export type SentinelContainmentAction =
  (typeof SENTINEL_CONTAINMENT_ACTIONS)[number];

export const SENTINEL_CONTAINMENT_TARGETS = [
  "user",
  "org",
  "ip_hash",
  "resource",
] as const;
export type SentinelContainmentTargetType =
  (typeof SENTINEL_CONTAINMENT_TARGETS)[number];

export const SENTINEL_CONTAINMENT_STATES = [
  "active",
  "expired",
  "lifted",
] as const;
export type SentinelContainmentState =
  (typeof SENTINEL_CONTAINMENT_STATES)[number];

export const SENTINEL_TRIAGE_STATUSES = [
  "unreviewed",
  "confirmed",
  "false_positive",
] as const;
export type SentinelTriageStatus = (typeof SENTINEL_TRIAGE_STATUSES)[number];

export const SENTINEL_BUCKET_SCOPES = [
  "user",
  "org",
  "ip_hash",
  "resource",
  "global",
] as const;
export type SentinelBucketScopeType = (typeof SENTINEL_BUCKET_SCOPES)[number];

export const SENTINEL_BASELINE_SCOPES = ["cohort", "user", "org"] as const;
export type SentinelBaselineScopeType =
  (typeof SENTINEL_BASELINE_SCOPES)[number];

export const SENTINEL_MATURITY_BANDS = [
  "new",
  "warming",
  "established",
] as const;
export type SentinelMaturityBand = (typeof SENTINEL_MATURITY_BANDS)[number];

export const SENTINEL_ALERT_CHANNELS = [
  "email",
  "webhook",
  "console",
] as const;
export type SentinelAlertChannel = (typeof SENTINEL_ALERT_CHANNELS)[number];

export const SENTINEL_ALERT_STATUSES = [
  "pending",
  "sent",
  "suppressed",
  "failed",
] as const;
export type SentinelAlertStatus = (typeof SENTINEL_ALERT_STATUSES)[number];

export const SENTINEL_SIGNAL_TYPES = [
  "auth.login_failed",
  "auth.mfa_failed",
  "auth.recovery_failed",
  "transfer.created",
  "transfer.pin_failed",
  "transfer.otp_failed",
  "abuse.report_submitted",
  "pow.failed",
  "rate_limit.hit",
  "quota.exceeded",
] as const;
export type SentinelSignalType = (typeof SENTINEL_SIGNAL_TYPES)[number];

export const MIN_SENTINEL_CONTAINMENT_TTL_MINUTES = 5;
export const MAX_SENTINEL_CONTAINMENT_TTL_MINUTES = 1440;

export const DEFAULT_SENTINEL_BUCKET_WINDOWS: readonly SentinelWindowMinutes[] = [
  5,
  15,
  60,
];

export type SentinelPrimitive = string | number | boolean | null;
export type SentinelMetadataMap = Record<string, SentinelPrimitive>;

export interface SentinelRuleConfig {
  readonly ruleKey: string;
  readonly displayName: string;
  readonly description: string;
  readonly domain: SentinelRuleDomain;
  readonly mode: SentinelRuleMode;
  readonly weight: number;
  readonly windowMinutes: SentinelWindowMinutes;
  readonly thresholdCount: number;
  readonly containmentAction: SentinelContainmentAction;
  readonly containmentTtlMinutes: number;
  readonly cooldownMinutes: number;
  readonly updatedByUserId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export const DEFAULT_SENTINEL_RULES: readonly Omit<
  SentinelRuleConfig,
  "updatedByUserId" | "createdAt" | "updatedAt"
>[] = [
  {
    ruleKey: "auth.credential_stuffing",
    displayName: "Credential stuffing burst",
    description:
      "Elevated failed sign-in attempts across accounts or IP hashes within a short window.",
    domain: "auth",
    mode: "shadow",
    weight: 40,
    windowMinutes: 15,
    thresholdCount: 12,
    containmentAction: "pow_step_up",
    containmentTtlMinutes: 30,
    cooldownMinutes: 60,
  },
  {
    ruleKey: "auth.mfa_bruteforce",
    displayName: "MFA verification brute-force",
    description:
      "Repeated invalid TOTP or recovery verification attempts against an account or IP hash.",
    domain: "auth",
    mode: "shadow",
    weight: 45,
    windowMinutes: 15,
    thresholdCount: 8,
    containmentAction: "rate_limit_tighten",
    containmentTtlMinutes: 30,
    cooldownMinutes: 60,
  },
  {
    ruleKey: "transfer.velocity_spike",
    displayName: "Transfer creation velocity spike",
    description:
      "Unusually rapid link creation volume relative to the account or cohort baseline.",
    domain: "transfer",
    mode: "shadow",
    weight: 40,
    windowMinutes: 60,
    thresholdCount: 40,
    containmentAction: "link_creation_pause",
    containmentTtlMinutes: 30,
    cooldownMinutes: 120,
  },
  {
    ruleKey: "transfer.pin_otp_probe",
    displayName: "Recipient PIN or OTP probing",
    description:
      "Repeated failed recipient unlock code or PIN verification probes on public delivery links.",
    domain: "transfer",
    mode: "shadow",
    weight: 40,
    windowMinutes: 15,
    thresholdCount: 15,
    containmentAction: "guest_access_throttle",
    containmentTtlMinutes: 30,
    cooldownMinutes: 60,
  },
  {
    ruleKey: "abuse.report_cluster",
    displayName: "Abuse report clustering",
    description:
      "Multiple independent metadata-only safety reports targeting related resources or senders.",
    domain: "abuse",
    mode: "shadow",
    weight: 50,
    windowMinutes: 60,
    thresholdCount: 5,
    containmentAction: "upload_cooldown",
    containmentTtlMinutes: 60,
    cooldownMinutes: 180,
  },
  {
    ruleKey: "network.pow_bypass_burst",
    displayName: "Proof-of-Work challenge failure burst",
    description:
      "Repeated missing, expired, or invalid Proof-of-Work headers on public endpoints.",
    domain: "network",
    mode: "shadow",
    weight: 40,
    windowMinutes: 15,
    thresholdCount: 10,
    containmentAction: "rate_limit_tighten",
    containmentTtlMinutes: 30,
    cooldownMinutes: 60,
  },
  {
    ruleKey: "quota.storage_burst",
    displayName: "Storage reservation burst",
    description:
      "Repeated quota boundary hits or oversized multipart upload reservation spikes.",
    domain: "quota",
    mode: "shadow",
    weight: 40,
    windowMinutes: 60,
    thresholdCount: 20,
    containmentAction: "upload_cooldown",
    containmentTtlMinutes: 30,
    cooldownMinutes: 120,
  },
];

export interface SentinelBaseline {
  readonly id: string;
  readonly scopeType: SentinelBaselineScopeType;
  readonly scopeKey: string;
  readonly metricKey: string;
  readonly windowMinutes: SentinelWindowMinutes;
  readonly planTier: PlanTier | null;
  readonly maturityBand: SentinelMaturityBand | null;
  readonly sampleCount: number;
  readonly meanValue: number;
  readonly stddevValue: number;
  readonly p95Value: number;
  readonly p99Value: number;
  readonly lastComputedAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SentinelContainment {
  readonly id: string;
  readonly targetType: SentinelContainmentTargetType;
  readonly targetId: string;
  readonly actionType: SentinelContainmentAction;
  readonly ruleKey: string;
  readonly state: SentinelContainmentState;
  readonly riskScore: number;
  readonly reasonCode: string;
  readonly metadata: SentinelMetadataMap;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly liftedAt: string | null;
  readonly liftedByUserId: string | null;
  readonly liftReason: string | null;
  readonly triageStatus?: SentinelTriageStatus;
  readonly triagedAt?: string | null;
  readonly triagedByUserId?: string | null;
  readonly triageNote?: string | null;
  readonly suppressUntil?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SentinelAlertOutboxRecord {
  readonly id: string;
  readonly dedupeKey: string;
  readonly channel: SentinelAlertChannel;
  readonly severity: SentinelSeverity;
  readonly ruleKey: string | null;
  readonly containmentId: string | null;
  readonly status: SentinelAlertStatus;
  readonly cooldownUntil: string;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly nextAttemptAt: string;
  readonly sentAt: string | null;
  readonly lastError: string | null;
  readonly payload: SentinelMetadataMap;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export const sentinelWindowMinutesSchema = z
  .number()
  .int()
  .refine(
    (v): v is SentinelWindowMinutes =>
      (SENTINEL_WINDOW_MINUTES as readonly number[]).includes(v),
    "Window must be one of 5, 15, 30, 60, or 1440 minutes.",
  );

export const sentinelRuleUpdateSchema = z.object({
  ruleKey: z.string().trim().min(1).max(120),
  mode: z.enum(SENTINEL_RULE_MODES).optional(),
  weight: z.number().int().min(0).max(1000).optional(),
  windowMinutes: sentinelWindowMinutesSchema.optional(),
  thresholdCount: z.number().int().min(1).max(100_000).optional(),
  containmentAction: z.enum(SENTINEL_CONTAINMENT_ACTIONS).optional(),
  containmentTtlMinutes: z
    .number()
    .int()
    .min(MIN_SENTINEL_CONTAINMENT_TTL_MINUTES)
    .max(MAX_SENTINEL_CONTAINMENT_TTL_MINUTES)
    .optional(),
  cooldownMinutes: z.number().int().min(1).max(1440).optional(),
  updatedByUserId: z.string().uuid().nullable().optional(),
});

export const createContainmentInputSchema = z.object({
  targetType: z.enum(SENTINEL_CONTAINMENT_TARGETS),
  targetId: z.string().trim().min(1).max(200),
  actionType: z.enum(SENTINEL_CONTAINMENT_ACTIONS),
  ruleKey: z.string().trim().min(1).max(120),
  ttlMinutes: z
    .number()
    .int()
    .min(MIN_SENTINEL_CONTAINMENT_TTL_MINUTES)
    .max(MAX_SENTINEL_CONTAINMENT_TTL_MINUTES),
  riskScore: z.number().int().min(0).max(10_000),
  reasonCode: z.string().trim().min(1).max(120),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const sentinelBaselineInputSchema = z.object({
  scopeType: z.enum(SENTINEL_BASELINE_SCOPES),
  scopeKey: z.string().trim().min(1).max(160),
  metricKey: z.string().trim().min(1).max(120),
  windowMinutes: sentinelWindowMinutesSchema,
  planTier: z.enum(PLAN_TIERS).nullable().optional(),
  maturityBand: z.enum(SENTINEL_MATURITY_BANDS).nullable().optional(),
  sampleCount: z.number().int().min(0),
  meanValue: z.number().finite().min(0),
  stddevValue: z.number().finite().min(0),
  p95Value: z.number().finite().min(0),
  p99Value: z.number().finite().min(0),
});

const FORBIDDEN_METADATA_TERMS = [
  "password",
  "secret",
  "token",
  "filename",
  "file_name",
  "plaintext",
  "payload",
  "content",
  "body",
  "note",
  "title",
  "email",
  "raw_ip",
  "fragment",
  "private_key",
  "verifier",
] as const;

const EXACT_FORBIDDEN_METADATA_KEYS = new Set([
  "ip",
  "ip_address",
  "client_ip",
  "remote_addr",
  "x_forwarded_for",
  "x_real_ip",
  "authorization",
]);

const MAX_METADATA_KEYS = 20;
const MAX_METADATA_STRING_LEN = 120;

function isForbiddenMetadataKey(key: string): boolean {
  const normalized = key.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_");
  if (EXACT_FORBIDDEN_METADATA_KEYS.has(normalized)) {
    return true;
  }
  return FORBIDDEN_METADATA_TERMS.some((term) => normalized.includes(term));
}

function sanitizeMetadataString(raw: string): string {
  const { sanitized } = stripFragmentKeysFromText(raw);
  if (sanitized.length <= MAX_METADATA_STRING_LEN) {
    return sanitized;
  }
  return sanitized.slice(0, MAX_METADATA_STRING_LEN);
}

/**
 * Normalizes Sentinel telemetry/containment metadata to flat primitive values,
 * dropping forbidden zero-knowledge keys and stripping any `#fragment` key material.
 */
export function sanitizeSentinelMetadata(
  raw?: Readonly<Record<string, unknown>> | null,
): SentinelMetadataMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const out: SentinelMetadataMap = {};
  let count = 0;

  for (const [key, value] of Object.entries(raw)) {
    if (count >= MAX_METADATA_KEYS) break;
    const cleanKey = key.trim().slice(0, 64);
    if (!cleanKey || isForbiddenMetadataKey(cleanKey)) {
      continue;
    }

    if (value === null) {
      out[cleanKey] = null;
      count += 1;
    } else if (typeof value === "boolean") {
      out[cleanKey] = value;
      count += 1;
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) {
        out[cleanKey] = value;
        count += 1;
      }
    } else if (typeof value === "string") {
      out[cleanKey] = sanitizeMetadataString(value);
      count += 1;
    }
  }

  return out;
}

export interface SentinelAlertMaskInput {
  readonly summary: string;
  readonly ruleKey?: string | null;
  readonly targetType?: SentinelContainmentTargetType | null;
  readonly targetId?: string | null;
  readonly ipHash?: string | null;
  readonly riskScore?: number | null;
  readonly eventCount?: number | null;
  readonly containmentAction?: SentinelContainmentAction | null;
  readonly expiresAt?: string | null;
  readonly extra?: Readonly<Record<string, unknown>> | null;
}

/**
 * Produces a strictly masked, metadata-only alert payload suitable for
 * email, webhook, or console outbox delivery without exposing raw IDs/IPs/emails.
 */
export function maskSentinelAlertPayload(
  input: SentinelAlertMaskInput,
): SentinelMetadataMap {
  const base: Record<string, unknown> = {
    ...(input.extra ?? {}),
    summary: input.summary,
  };
  if (input.ruleKey) base.rule_key = input.ruleKey;
  if (input.targetType) base.target_type = input.targetType;
  if (input.targetId) {
    base.target_prefix = input.targetId.trim().slice(0, 12);
  }
  if (input.ipHash) {
    base.ip_hash_prefix = input.ipHash.trim().slice(0, 12);
  }
  if (typeof input.riskScore === "number" && Number.isFinite(input.riskScore)) {
    base.risk_score = Math.max(0, Math.round(input.riskScore));
  }
  if (
    typeof input.eventCount === "number" &&
    Number.isFinite(input.eventCount)
  ) {
    base.event_count = Math.max(0, Math.round(input.eventCount));
  }
  if (input.containmentAction) {
    base.containment_action = input.containmentAction;
  }
  if (input.expiresAt) {
    base.expires_at = input.expiresAt;
  }
  return sanitizeSentinelMetadata(base);
}

/**
 * Truncates a timestamp to the start of its aligned UTC bucket window.
 */
export function computeBucketStart(
  date: Date,
  windowMinutes: SentinelWindowMinutes,
): Date {
  const windowMs = windowMinutes * 60_000;
  const floored = Math.floor(date.getTime() / windowMs) * windowMs;
  return new Date(floored);
}
