/**
 * Isomorphic SHA-256 governance & security audit hash-chain helpers shared between
 * Postgres writers (Node `crypto.subtle`) and browser/CLI offline verifiers.
 */

import { normalizeAuditTimestampIso } from "@/lib/audit/chain";

export const GOVERNANCE_GENESIS_HASH = "0".repeat(64);
export const GOVERNANCE_AUDIT_VERSION = "gateward-gov-audit-v1";

export const GOVERNANCE_EVENT_TYPES = [
  "member.invited",
  "member.accepted",
  "member.joined",
  "member.invite_revoked",
  "member.revoked",
  "member.role_changed",
  "policy.updated",
  "apikey.created",
  "apikey.revoked",
  "webhook.created",
  "webhook.deleted",
  "transfer.settings_updated",
  "dropbox.closed",
  "dropbox.paused",
  "dropbox.resumed",
  "dropbox.cloned",
  "dropbox.slot_reviewed",
  "dropbox.chase_updated",
  "session.revoked",
  "password.changed",
  "password.reset_email",
  "recovery_key.rotated",
  "email.changed",
  "account.profile_updated",
  "account.metadata_exported",
  "org.ownership_transferred",
  "identity_key.rotated",
  "storage.updated",
  "storage.deleted",
  "quorum.approved",
  "domain.added",
  "domain.verified",
  "domain.deleted",
  "billing.plan_changed",
  "room.created",
  "room.burned",
  "room.uploads_paused",
  "room.uploads_resumed",
  "room.pin_rotated",
  "matter.created",
  "matter.burned",
  "template.created",
  "template.deleted",
  "portal.updated",
  "transfer.attested",
  "reminder.sent",
  "batch.created",
  "batch.revoked",
  "compliance.pack_exported",
  "operator.report_triaged",
  "operator.resource_takedown",
  "operator.user_verified",
  "operator.user_suspended",
  "operator.user_unsuspended",
  "operator.user_sessions_revoked",
  "operator.sessions_revoked_global",
  "operator.user_totp_reset",
  "operator.user_plan_overridden",
  "operator.user_deleted",
  "operator.settings_updated",
  "operator.resource_bulk_takedown",
  "operator.resource_expiry_updated",
  "operator.job_retried",
  "operator.jobs_bulk_retried",
  "operator.job_dismissed",
  "operator.reaper_triggered",
  "operator.webhooks_triggered",
  "operator.org_portal_toggled",
  "operator.blocklist_added",
  "operator.blocklist_revoked",
  "operator.audit_verified",
  "operator.audit_exported",
  "operator.step_up_verified",
  "operator.step_up_failed",
  "operator.console_unlocked",
  "operator.unlock_failed",
  "operator.console_locked",
  "operator.maintenance_scheduled",
  "operator.maintenance_cancelled",
  "operator.sandbox_updated",
  "operator.sandbox_exited",
  "operator.sandbox_published",
] as const;

export type GovernanceEventType = (typeof GOVERNANCE_EVENT_TYPES)[number];
export type GovernanceScopeType = "user" | "org";

export interface GovernanceAuditEntry {
  readonly seq: number;
  readonly id: string;
  readonly scopeType: GovernanceScopeType;
  readonly scopeId: string;
  readonly actorUserId: string | null;
  readonly eventType: string;
  readonly targetId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly ipHashPrefix: string;
  readonly createdAt: string;
  readonly prevEventHash: string;
  readonly eventHash: string;
}

export interface GovernanceCanonicalInput {
  readonly seq: number;
  readonly id: string;
  readonly scopeType: GovernanceScopeType;
  readonly scopeId: string;
  readonly actorUserId: string | null;
  readonly eventType: string;
  readonly targetId: string | null;
  readonly metadata: unknown;
  readonly ipHashPrefix: string;
  readonly createdAt: string | Date;
  readonly prevEventHash: string;
}

export interface GovernanceChainVerificationResult {
  readonly valid: boolean;
  readonly totalChecked: number;
  readonly headHash: string | null;
  readonly brokenAtSeq: number | null;
  readonly reason: string | null;
}

const utf8Encoder = new TextEncoder();

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (typeof value === "object" && value !== null) {
    const src = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(src).sort()) {
      const entry = src[key];
      if (entry !== undefined) {
        sorted[key] = sortJsonValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic recursive sorted-key JSON serializer so Postgres `JSONB` key reordering
 * never breaks offline SHA-256 hash verification or Ed25519 receipt verification.
 */
export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(sortJsonValue(value ?? {}));
}

function bytesToLowerHex(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Builds the canonical pipe-delimited string committed into each governance audit row's SHA-256 digest.
 */
export function buildGovernanceCanonicalString(
  input: GovernanceCanonicalInput,
): string {
  return [
    GOVERNANCE_AUDIT_VERSION,
    String(input.seq),
    input.id,
    input.scopeType,
    input.scopeId,
    input.actorUserId ?? "",
    input.eventType,
    input.targetId ?? "",
    canonicalJsonStringify(input.metadata ?? {}),
    input.ipHashPrefix.slice(0, 12),
    normalizeAuditTimestampIso(input.createdAt),
    input.prevEventHash,
  ].join("|");
}

/**
 * Computes the lowercase SHA-256 hex digest of a governance audit row using native Web Crypto.
 */
export async function computeGovernanceEventHash(
  input: GovernanceCanonicalInput,
): Promise<string> {
  const canonical = buildGovernanceCanonicalString(input);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    utf8Encoder.encode(canonical),
  );
  return bytesToLowerHex(digest);
}

/**
 * Verifies the cryptographic integrity of governance audit entries for a single `(scopeType, scopeId)` chain.
 */
export async function verifyGovernanceAuditChain(
  entries: readonly GovernanceAuditEntry[],
  expectedScopeType?: GovernanceScopeType,
  expectedScopeId?: string,
): Promise<GovernanceChainVerificationResult> {
  if (entries.length === 0) {
    return {
      valid: true,
      totalChecked: 0,
      headHash: null,
      brokenAtSeq: null,
      reason: null,
    };
  }

  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  let expectedPrev = GOVERNANCE_GENESIS_HASH;
  let headHash: string | null = null;

  for (const entry of ordered) {
    if (expectedScopeType && entry.scopeType !== expectedScopeType) {
      return {
        valid: false,
        totalChecked: ordered.length,
        headHash,
        brokenAtSeq: entry.seq,
        reason: `Unexpected scopeType '${entry.scopeType}' at seq #${entry.seq}.`,
      };
    }
    if (expectedScopeId && entry.scopeId !== expectedScopeId) {
      return {
        valid: false,
        totalChecked: ordered.length,
        headHash,
        brokenAtSeq: entry.seq,
        reason: `Unexpected scopeId '${entry.scopeId}' at seq #${entry.seq}.`,
      };
    }

    if (entry.prevEventHash !== expectedPrev) {
      return {
        valid: false,
        totalChecked: ordered.length,
        headHash,
        brokenAtSeq: entry.seq,
        reason: `Governance chain link mismatch at seq #${entry.seq}: prev_event_hash does not match prior event.`,
      };
    }

    const expectedHash = await computeGovernanceEventHash(entry);
    if (entry.eventHash !== expectedHash) {
      return {
        valid: false,
        totalChecked: ordered.length,
        headHash,
        brokenAtSeq: entry.seq,
        reason: `Governance digest mismatch at seq #${entry.seq}: event payload does not match stored SHA-256 hash.`,
      };
    }

    expectedPrev = entry.eventHash;
    headHash = entry.eventHash;
  }

  return {
    valid: true,
    totalChecked: ordered.length,
    headHash,
    brokenAtSeq: null,
    reason: null,
  };
}
