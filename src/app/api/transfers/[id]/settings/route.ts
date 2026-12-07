import {
  assertTransferApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { getPlanLimits, normalizePlanTier } from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { loadEffectiveTransferPolicyForUser } from "@/lib/orgs/policies";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { computeLiveTransferStatus } from "@/lib/transfers/status";
import {
  transferIdSchema,
  updateTransferSettingsSchema,
  validateTransferSettingsAdjustment,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

class TransferSettingsError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly overrideResponse?: Response,
  ) {
    super(message);
  }
}

interface LockedTransferSettingsRow {
  id: string;
  sender_id: string | null;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  organization_id: string | null;
  resolved_org_id: string | null;
  status: string;
  created_at: Date;
  expires_at: Date;
  available_at: Date | null;
  burn_after_view: boolean;
  max_downloads: number | null;
  download_count: number;
  require_attestation: boolean;
  required_attestation_count: number;
  org_admin_role: string | null;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.transferSettingsUpdate,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateTransferSettingsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid transfer settings payload.",
      },
      400,
    );
  }

  const planLimits = getPlanLimits(normalizePlanTier(session.user.planTier));
  const ipHash = hashClientIp(request);

  try {
    const updated = await withTransaction(async (client) => {
      const txRes = await client.query<LockedTransferSettingsRow>(
        `SELECT
           t.id,
           t.sender_id,
           t.direction,
           t.organization_id,
           COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id) AS resolved_org_id,
           t.status,
           t.created_at,
           t.expires_at,
           t.available_at,
           t.burn_after_view,
           t.max_downloads,
           t.download_count,
           t.require_attestation,
           t.required_attestation_count,
           om.role AS org_admin_role
         FROM transfers t
         LEFT JOIN dropboxes d ON d.id = t.dropbox_id
         LEFT JOIN matters m ON m.id = t.matter_id
         LEFT JOIN dispatch_batches b ON b.id = t.batch_id
         LEFT JOIN organization_members om
           ON om.organization_id = COALESCE(t.organization_id, d.organization_id)
          AND om.user_id = $2
          AND om.status = 'active'
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [id, session.user.id],
      );

      const row = txRes.rows[0];
      if (!row) {
        throw new TransferSettingsError(404, "Transfer not found.");
      }

      const isOwner = row.sender_id === session.user.id;
      const isOrgAdmin =
        row.org_admin_role === "owner" || row.org_admin_role === "admin";
      if (!isOwner && !isOrgAdmin) {
        throw new TransferSettingsError(404, "Transfer not found.");
      }

      const scopeDenied = assertTransferApiKeyOrgAccess(session, {
        direction: row.direction,
        resolvedOrgId: row.resolved_org_id,
      });
      if (scopeDenied) {
        throw new TransferSettingsError(
          403,
          "API key organization scope mismatch.",
          undefined,
          scopeDenied,
        );
      }

      if (row.direction !== "contact_drop" && row.resolved_org_id) {
        const mfaDenied = await assertOrgMemberMfa(
          session.user.id,
          row.resolved_org_id,
          client,
        );
        if (mfaDenied) {
          throw new TransferSettingsError(
            403,
            "Organization MFA required.",
            "ORG_MFA_REQUIRED",
            mfaDenied,
          );
        }
      }

      const effectivePolicy = await loadEffectiveTransferPolicyForUser(
        session.user.id,
        row.direction === "contact_drop" ? null : row.resolved_org_id,
      );

      const validation = validateTransferSettingsAdjustment({
        status: row.status,
        createdAt: row.created_at,
        currentExpiresAt: row.expires_at,
        availableAt: row.available_at,
        currentBurnAfterView: row.burn_after_view,
        currentMaxDownloads: row.max_downloads,
        downloadCount: row.download_count,
        requireAttestation: row.require_attestation,
        requiredAttestationCount: row.required_attestation_count,
        planMaxTtlSeconds: planLimits.maxTtlSeconds,
        policyMaxTtlSeconds: effectivePolicy.maxTtlSeconds,
        forceBurnAfterView: effectivePolicy.forceBurnAfterView,
        nextExpiresAtIso: parsed.data.expires_at,
        extendSeconds: parsed.data.extend_seconds,
        nextMaxDownloads: parsed.data.max_downloads,
      });

      if (!validation.ok) {
        throw new TransferSettingsError(
          validation.status,
          validation.error,
          validation.code,
        );
      }

      await client.query(
        `UPDATE transfers
         SET expires_at = $2,
             max_downloads = $3,
             burn_after_view = $4
         WHERE id = $1`,
        [
          row.id,
          validation.expiresAt.toISOString(),
          validation.maxDownloads,
          validation.burnAfterView,
        ],
      );

      const govScopeType = row.resolved_org_id ? "org" : "user";
      const govScopeId = row.resolved_org_id ?? session.user.id;
      await insertGovernanceAuditEvent(client, {
        scopeType: govScopeType,
        scopeId: govScopeId,
        actorUserId: session.user.id,
        eventType: "transfer.settings_updated",
        targetId: row.id,
        metadata: {
          prev_expires_at: row.expires_at.toISOString(),
          next_expires_at: validation.expiresAt.toISOString(),
          prev_max_downloads: row.max_downloads,
          next_max_downloads: validation.maxDownloads,
        },
        ipHash,
      });

      const liveStatus = computeLiveTransferStatus({
        status: row.status,
        downloadCount: row.download_count,
        expiresAt: validation.expiresAt,
      });

      return {
        transfer_uuid: row.id,
        expires_at: validation.expiresAt.toISOString(),
        burn_after_view: validation.burnAfterView,
        max_downloads: validation.maxDownloads,
        live_status: liveStatus,
      };
    });

    return jsonNoStore({ ok: true, ...updated });
  } catch (err) {
    if (err instanceof TransferSettingsError) {
      if (err.overrideResponse) return err.overrideResponse;
      return jsonNoStore(
        err.code ? { error: err.message, code: err.code } : { error: err.message },
        err.status,
      );
    }
    throw err;
  }
}
