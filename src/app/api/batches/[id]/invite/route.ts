import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import {
  batchIdSchema,
  sendBatchDropboxInviteSchema,
} from "@/lib/batches/validation";
import { query, withTransaction } from "@/lib/db";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { renderDropboxInviteEmail } from "@/lib/email/templates";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import {
  evaluateRecipientDomainAgainstPolicy,
  loadEffectiveTransferPolicyForUser,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

function resolveAppOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

class InvitePrecheckError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly customResponse?: Response,
  ) {
    super(message);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const ipHash = hashClientIp(request);
  const actorCtx = {
    userId: session.user.id,
    email: session.user.email,
    emailVerifiedAt: session.user.emailVerifiedAt,
  };

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.batchDropboxInvite,
  );
  if (limited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/batches/[id]/invite",
      statusCode: 429,
      ruleKey: "transfer.velocity_spike",
      ipHash,
      actor: actorCtx,
      targetType: "user",
      targetId: session.user.id,
    }).catch(() => undefined);
    return limited;
  }

  const containmentHit = await checkActiveSentinelContainment({
    targetType: "user",
    targetId: session.user.id,
    actions: ["link_creation_pause", "upload_cooldown"],
    actor: actorCtx,
  });
  if (containmentHit) {
    return sentinelContainmentResponse(containmentHit);
  }

  const { id: batchId } = await context.params;
  if (!batchIdSchema.safeParse(batchId).success) {
    return jsonNoStore({ error: "Invalid batch identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = sendBatchDropboxInviteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid dropbox invitation parameters.",
      },
      400,
    );
  }

  const { recipient_email, dropbox_id, custom_note } = parsed.data;

  let claim: {
    dropboxId: string;
    dropboxTitle: string;
    expiresAt: Date;
    organizationId: string | null;
  };

  try {
    claim = await withTransaction(async (client) => {
      const batchRes = await client.query<{
        id: string;
        creator_user_id: string;
        organization_id: string | null;
        target_dropbox_id: string | null;
        mode: string;
        status: string;
        recipient_count: number;
        dispatched_count: number;
        member_status: string | null;
      }>(
        `SELECT
           b.id,
           b.creator_user_id,
           b.organization_id,
           b.target_dropbox_id,
           b.mode,
           b.status,
           b.recipient_count,
           b.dispatched_count,
           om.status AS member_status
         FROM dispatch_batches b
         LEFT JOIN organization_members om
           ON om.organization_id = b.organization_id
          AND om.user_id = $2
          AND om.status = 'active'
         WHERE b.id = $1
         FOR UPDATE OF b`,
        [batchId, session.user.id],
      );
      const batch = batchRes.rows[0];
      const hasBatchAccess = batch
        ? batch.organization_id
          ? batch.member_status === "active" &&
            batch.creator_user_id === session.user.id
          : batch.creator_user_id === session.user.id
        : false;
      if (!batch || !hasBatchAccess) {
        throw new InvitePrecheckError(404, "Dispatch batch not found.");
      }
      const batchScopeDenied = assertApiKeyOrgAccess(
        session,
        batch.organization_id,
      );
      if (batchScopeDenied) {
        throw new InvitePrecheckError(
          403,
          "API key is restricted to a different organization scope.",
          batchScopeDenied,
        );
      }
      const mfaDenied = await assertOrgMemberMfa(
        session.user.id,
        batch.organization_id,
        client,
      );
      if (mfaDenied) {
        throw new InvitePrecheckError(403, "ORG_MFA_REQUIRED", mfaDenied);
      }
      if (batch.mode !== "dropbox_invite") {
        throw new InvitePrecheckError(
          400,
          "Batch is not configured for dropbox invitations.",
        );
      }
      if (batch.status !== "active") {
        throw new InvitePrecheckError(
          409,
          "This dispatch batch has already been revoked.",
        );
      }
      if (batch.dispatched_count >= batch.recipient_count) {
        throw new InvitePrecheckError(
          409,
          "Batch recipient capacity has been reached.",
        );
      }

      const resolvedBoxId = dropbox_id ?? batch.target_dropbox_id;
      if (!resolvedBoxId) {
        throw new InvitePrecheckError(
          400,
          "Target dropbox_id is required for this invitation.",
        );
      }

      const boxRes = await client.query<{
        id: string;
        title: string;
        owner_id: string;
        organization_id: string | null;
        batch_id: string | null;
        status: string;
        expires_at: Date;
      }>(
        `SELECT id, title, owner_id, organization_id, batch_id, status, expires_at
         FROM dropboxes
         WHERE id = $1
         LIMIT 1`,
        [resolvedBoxId],
      );
      const box = boxRes.rows[0];
      if (
        !box ||
        box.status !== "active" ||
        box.expires_at.getTime() <= Date.now()
      ) {
        throw new InvitePrecheckError(
          404,
          "Target dropbox is closed, expired, or unavailable.",
        );
      }
      if ((box.organization_id ?? null) !== (batch.organization_id ?? null)) {
        throw new InvitePrecheckError(
          400,
          "Target dropbox scope does not match batch scope.",
        );
      }
      if (box.batch_id !== null && box.batch_id !== batch.id) {
        throw new InvitePrecheckError(
          403,
          "Target dropbox belongs to a different batch.",
        );
      }
      if (!box.organization_id && box.owner_id !== session.user.id) {
        throw new InvitePrecheckError(
          403,
          "You do not own the target dropbox.",
        );
      }

      const effectivePolicy = await loadEffectiveTransferPolicyForUser(
        session.user.id,
        batch.organization_id,
      );
      const domainCheck = evaluateRecipientDomainAgainstPolicy(
        effectivePolicy,
        recipient_email,
      );
      if (!domainCheck.ok) {
        throw new InvitePrecheckError(
          403,
          domainCheck.violation.error,
          policyViolationResponse(domainCheck.violation),
        );
      }

      await client.query(
        `UPDATE dispatch_batches
         SET dispatched_count = dispatched_count + 1
         WHERE id = $1`,
        [batch.id],
      );

      return {
        dropboxId: box.id,
        dropboxTitle: box.title,
        expiresAt: box.expires_at,
        organizationId: batch.organization_id,
      };
    });
  } catch (err) {
    if (err instanceof InvitePrecheckError) {
      return err.customResponse ?? jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }

  const brandingRes = await query<{
    email: string;
    org_name: string | null;
    brand_accent_hex: string | null;
  }>(
    `SELECT
       u.email,
       COALESCE(o.name, u.org_name) AS org_name,
       COALESCE(o.brand_accent_hex, u.brand_accent_hex) AS brand_accent_hex
     FROM users u
     LEFT JOIN organizations o ON o.id = $2
     WHERE u.id = $1
     LIMIT 1`,
    [session.user.id, claim.organizationId],
  );
  const brandRow = brandingRes.rows[0];
  const dropboxUrl = `${resolveAppOrigin(request)}/u/${claim.dropboxId}`;

  const msg = renderDropboxInviteEmail({
    to: recipient_email,
    dropboxUrl,
    dropboxTitle: claim.dropboxTitle,
    senderEmail: brandRow?.email ?? session.user.email,
    orgName: brandRow?.org_name ?? null,
    brandAccentHex: brandRow?.brand_accent_hex ?? null,
    expiresAtIso: claim.expiresAt.toISOString(),
    customNote: custom_note ?? null,
  });

  let delivery: { delivered: boolean; queuedForRetry: boolean };
  try {
    delivery = await sendEmailWithRetryFallback(msg);
  } catch {
    await query(
      `UPDATE dispatch_batches
       SET dispatched_count = GREATEST(0, dispatched_count - 1)
       WHERE id = $1`,
      [batchId],
    ).catch(() => undefined);

    return jsonNoStore(
      { error: "Failed to dispatch dropbox invitation via SMTP." },
      502,
    );
  }

  const status = delivery.queuedForRetry ? 202 : 200;
  void emitSentinelSignal({
    signalType: "transfer.created",
    severity: "info",
    routeKey: "POST /api/batches/[id]/invite",
    statusCode: status,
    ruleKey: "transfer.velocity_spike",
    ipHash,
    orgId: claim.organizationId,
    actor: actorCtx,
    targetType: "user",
    targetId: session.user.id,
    metadata: { queued: delivery.queuedForRetry },
  }).catch(() => undefined);

  return jsonNoStore(
    {
      sent: delivery.delivered,
      queued: delivery.queuedForRetry,
      batch_id: batchId,
      dropbox_id: claim.dropboxId,
    },
    status,
  );
}
