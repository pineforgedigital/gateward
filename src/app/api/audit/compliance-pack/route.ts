import { z } from "zod";
import { AUDIT_GENESIS_HASH } from "@/lib/audit/chain";
import { GOVERNANCE_GENESIS_HASH } from "@/lib/audit/governance";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  checkAuditExportEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import {
  COMPLIANCE_PACK_SCHEMA,
  type CompliancePackGovernanceAuditEvent,
  type CompliancePackOrgPolicySnapshot,
  type CompliancePackTransferAuditEvent,
  MAX_COMPLIANCE_PACK_ATTESTATIONS,
  MAX_COMPLIANCE_PACK_EVENTS,
} from "@/lib/receipts/compliance-pack";
import { getReceiptPublicKeyInfo, signCompliancePack } from "@/lib/receipts/ed25519";
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const compliancePackQuerySchema = z.object({
  org_id: z.string().uuid("Invalid organization identifier.").optional(),
  from: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), "Invalid 'from' timestamp.")
    .optional(),
  to: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), "Invalid 'to' timestamp.")
    .optional(),
  download: z.enum(["1"]).optional(),
});

interface TransferAuditRow {
  seq: string;
  id: string;
  chain_user_id: string | null;
  transfer_id: string | null;
  actor_user_id: string | null;
  event_type: string;
  ip_hash: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: Date;
}

interface GovAuditRow {
  seq: string;
  id: string;
  scope_type: "user" | "org";
  scope_id: string;
  actor_user_id: string | null;
  event_type: string;
  target_id: string | null;
  metadata_json: Record<string, unknown>;
  ip_hash: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: Date;
}

interface OrgPolicyRow {
  require_pin: boolean;
  require_split_key_email: boolean;
  force_burn_after_view: boolean;
  enforce_watermark_preview: boolean;
  require_member_mfa: boolean;
  max_ttl_seconds: number | null;
  allowed_recipient_domains: string[];
  updated_at: Date | null;
}

interface AttestationExportRow {
  receipt_json: SignedAttestationEnvelope;
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "audit:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.compliancePackExport,
  );
  if (limited) return limited;

  const entitlementViolation = checkAuditExportEntitlement(session.user.planTier);
  if (entitlementViolation) {
    return planUpgradeRequiredResponse(entitlementViolation);
  }

  const url = new URL(request.url);
  const parsed = compliancePackQuerySchema.safeParse({
    org_id: url.searchParams.get("org_id") || undefined,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    download: url.searchParams.get("download") || undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid compliance pack query parameters.",
      },
      400,
    );
  }

  const { org_id, from, to, download } = parsed.data;
  const scopeDenied = assertApiKeyOrgAccess(session, org_id ?? null);
  if (scopeDenied) return scopeDenied;

  const fromIso = from ? new Date(from).toISOString() : null;
  const toIso = to ? new Date(to).toISOString() : null;
  if (fromIso && toIso && Date.parse(fromIso) > Date.parse(toIso)) {
    return jsonNoStore(
      { error: "'from' timestamp must be earlier than or equal to 'to'." },
      400,
    );
  }

  const scopeType: "user" | "org" = org_id ? "org" : "user";
  const scopeId = org_id ?? session.user.id;

  if (org_id) {
    const memberRes = await query<{ role: string }>(
      `SELECT role
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
         AND status = 'active'
       LIMIT 1`,
      [org_id, session.user.id],
    );
    const role = memberRes.rows[0]?.role;
    if (role !== "owner" && role !== "admin") {
      return jsonNoStore(
        { error: "Organization owner or admin role is required to export org compliance packs." },
        403,
      );
    }
    const mfaDenied = await assertOrgMemberMfa(session.user.id, org_id);
    if (mfaDenied) return mfaDenied;
  }

  const ipHash = hashClientIp(request);
  const exportedAt = new Date().toISOString();

  const snapshot = await withTransaction(async (client) => {
    // Log the export event first so the snapshotted governance chain contains it and remains genesis-verifiable
    await insertGovernanceAuditEvent(client, {
      scopeType,
      scopeId,
      actorUserId: session.user.id,
      eventType: "compliance.pack_exported",
      targetId: scopeId,
      metadata: {
        scope_type: scopeType,
        ...(fromIso ? { window_from: fromIso } : {}),
        ...(toIso ? { window_to: toIso } : {}),
      },
      ipHash,
    });

    const govConditions = ["gae.scope_type = $1", "gae.scope_id = $2"];
    const govValues: unknown[] = [scopeType, scopeId];
    if (fromIso) {
      govValues.push(fromIso);
      govConditions.push(`gae.created_at >= $${govValues.length}::timestamptz`);
    }
    if (toIso) {
      govValues.push(toIso);
      govConditions.push(`gae.created_at <= $${govValues.length}::timestamptz`);
    }

    const govRes = await client.query<GovAuditRow>(
      `SELECT
         gae.seq::text AS seq,
         gae.id,
         gae.scope_type,
         gae.scope_id,
         gae.actor_user_id,
         gae.event_type,
         gae.target_id,
         gae.metadata_json,
         gae.ip_hash,
         gae.prev_event_hash,
         gae.event_hash,
         gae.created_at
       FROM governance_audit_events gae
       WHERE ${govConditions.join(" AND ")}
       ORDER BY gae.seq ASC
       LIMIT ${MAX_COMPLIANCE_PACK_EVENTS + 1}`,
      govValues,
    );

    const govTruncated = govRes.rows.length > MAX_COMPLIANCE_PACK_EVENTS;
    const govRows = govRes.rows.slice(0, MAX_COMPLIANCE_PACK_EVENTS);
    const govEvents: CompliancePackGovernanceAuditEvent[] = govRows.map((r) => ({
      seq: Number.parseInt(r.seq, 10),
      id: r.id,
      scope_type: r.scope_type,
      scope_id: r.scope_id,
      actor_user_id: r.actor_user_id,
      event_type: r.event_type,
      target_id: r.target_id,
      metadata: r.metadata_json ?? {},
      ip_hash_prefix: r.ip_hash.slice(0, 12),
      prev_event_hash: r.prev_event_hash,
      event_hash: r.event_hash,
      created_at: r.created_at.toISOString(),
    }));
    const govAnchored =
      govEvents.length === 0 ||
      govEvents[0]!.prev_event_hash === GOVERNANCE_GENESIS_HASH;
    const govHeadHash =
      govEvents.length > 0 ? govEvents[govEvents.length - 1]!.event_hash : null;

    let transferEvents: CompliancePackTransferAuditEvent[] = [];
    let transferTruncated = false;
    let transferAnchored = true;
    let transferHeadHash: string | null = null;

    if (scopeType === "user") {
      const txConditions = ["ae.chain_user_id = $1"];
      const txValues: unknown[] = [session.user.id];
      if (fromIso) {
        txValues.push(fromIso);
        txConditions.push(`ae.created_at >= $${txValues.length}::timestamptz`);
      }
      if (toIso) {
        txValues.push(toIso);
        txConditions.push(`ae.created_at <= $${txValues.length}::timestamptz`);
      }

      const txRes = await client.query<TransferAuditRow>(
        `SELECT
           ae.seq::text AS seq,
           ae.id,
           ae.chain_user_id,
           ae.transfer_id,
           ae.actor_user_id,
           ae.event_type,
           ae.ip_hash,
           ae.prev_event_hash,
           ae.event_hash,
           ae.created_at
         FROM audit_events ae
         WHERE ${txConditions.join(" AND ")}
         ORDER BY ae.seq ASC
         LIMIT ${MAX_COMPLIANCE_PACK_EVENTS + 1}`,
        txValues,
      );

      transferTruncated = txRes.rows.length > MAX_COMPLIANCE_PACK_EVENTS;
      const txRows = txRes.rows.slice(0, MAX_COMPLIANCE_PACK_EVENTS);
      transferEvents = txRows.map((r) => ({
        seq: Number.parseInt(r.seq, 10),
        id: r.id,
        chain_user_id: r.chain_user_id,
        transfer_id: r.transfer_id,
        actor_user_id: r.actor_user_id,
        event_type: r.event_type,
        ip_hash_prefix: r.ip_hash.slice(0, 12),
        prev_event_hash: r.prev_event_hash,
        event_hash: r.event_hash,
        created_at: r.created_at.toISOString(),
      }));
      transferAnchored =
        transferEvents.length === 0 ||
        transferEvents[0]!.prev_event_hash === AUDIT_GENESIS_HASH;
      transferHeadHash =
        transferEvents.length > 0
          ? transferEvents[transferEvents.length - 1]!.event_hash
          : null;
    }

    let policySnapshot: CompliancePackOrgPolicySnapshot | null = null;
    if (scopeType === "org") {
      const polRes = await client.query<OrgPolicyRow>(
        `SELECT
           require_pin,
           require_split_key_email,
           force_burn_after_view,
           enforce_watermark_preview,
           require_member_mfa,
           max_ttl_seconds,
           allowed_recipient_domains,
           updated_at
         FROM org_policies
         WHERE organization_id = $1
         LIMIT 1`,
        [scopeId],
      );
      const pol = polRes.rows[0];
      policySnapshot = pol
        ? {
            require_pin: pol.require_pin,
            require_split_key_email: pol.require_split_key_email,
            force_burn_after_view: pol.force_burn_after_view,
            enforce_watermark_preview: pol.enforce_watermark_preview,
            require_member_mfa: pol.require_member_mfa,
            max_ttl_seconds: pol.max_ttl_seconds,
            allowed_recipient_domains: pol.allowed_recipient_domains ?? [],
            updated_at: pol.updated_at ? pol.updated_at.toISOString() : null,
          }
        : {
            require_pin: false,
            require_split_key_email: false,
            force_burn_after_view: false,
            enforce_watermark_preview: false,
            require_member_mfa: false,
            max_ttl_seconds: null,
            allowed_recipient_domains: [],
            updated_at: null,
          };
    }

    const attConditions =
      scopeType === "org"
        ? ["COALESCE(t.organization_id, d.organization_id, m.organization_id) = $1"]
        : [
            `(t.sender_id = $1 OR (
               t.recipient_id = $1
               AND (
                 COALESCE(t.organization_id, d.organization_id) IS NULL
                 OR EXISTS (
                   SELECT 1
                   FROM organization_members om_rec
                   WHERE om_rec.organization_id = COALESCE(t.organization_id, d.organization_id)
                     AND om_rec.user_id = $1
                     AND om_rec.status = 'active'
                 )
               )
             ))`,
          ];
    const attValues: unknown[] = [scopeId];
    if (fromIso) {
      attValues.push(fromIso);
      attConditions.push(`ta.attested_at >= $${attValues.length}::timestamptz`);
    }
    if (toIso) {
      attValues.push(toIso);
      attConditions.push(`ta.attested_at <= $${attValues.length}::timestamptz`);
    }

    const attRes = await client.query<AttestationExportRow>(
      `SELECT ta.receipt_json
       FROM transfer_attestations ta
       JOIN transfers t ON t.id = ta.transfer_id
       LEFT JOIN dropboxes d ON d.id = t.dropbox_id
       LEFT JOIN matters m ON m.id = t.matter_id
       WHERE ${attConditions.join(" AND ")}
       ORDER BY ta.transfer_id ASC, ta.attestation_step ASC
       LIMIT ${MAX_COMPLIANCE_PACK_ATTESTATIONS + 1}`,
      attValues,
    );
    const attestationsTruncated =
      attRes.rows.length > MAX_COMPLIANCE_PACK_ATTESTATIONS;
    const attestations = attRes.rows
      .slice(0, MAX_COMPLIANCE_PACK_ATTESTATIONS)
      .map((r) => r.receipt_json);

    return {
      govEvents,
      govAnchored,
      govTruncated,
      govHeadHash,
      transferEvents,
      transferAnchored,
      transferTruncated,
      transferHeadHash,
      policySnapshot,
      attestations,
      attestationsTruncated,
    };
  });

  const receiptKey = await getReceiptPublicKeyInfo();
  const signedPack = await signCompliancePack({
    schema: COMPLIANCE_PACK_SCHEMA,
    exported_at: exportedAt,
    scope_type: scopeType,
    scope_id: scopeId,
    window_from: fromIso,
    window_to: toIso,
    policy_snapshot: snapshot.policySnapshot,
    receipt_keys: [receiptKey],
    transfer_audit_chain: {
      anchored_from_genesis: snapshot.transferAnchored,
      truncated: snapshot.transferTruncated,
      event_count: snapshot.transferEvents.length,
      head_hash: snapshot.transferHeadHash,
      events: snapshot.transferEvents,
    },
    governance_audit_chain: {
      anchored_from_genesis: snapshot.govAnchored,
      truncated: snapshot.govTruncated,
      event_count: snapshot.govEvents.length,
      head_hash: snapshot.govHeadHash,
      events: snapshot.govEvents,
    },
    attestations: snapshot.attestations,
    attestations_truncated: snapshot.attestationsTruncated,
  });

  if (download === "1") {
    const dateSlug = exportedAt.slice(0, 10);
    return new Response(JSON.stringify(signedPack, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="gateward-compliance-pack-${scopeType}-${dateSlug}.json"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return jsonNoStore(signedPack);
}
