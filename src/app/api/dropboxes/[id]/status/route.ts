import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { computeLiveDropboxStatus, updateDropboxStatusSchema } from "@/lib/dropboxes/validation";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

class DropboxStatusError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly overrideResponse?: Response,
  ) {
    super(message);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.dropboxChaseManage,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid dropbox identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateDropboxStatusSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid dropbox status update.",
      },
      400,
    );
  }

  const nextStatus = parsed.data.status;
  const ipHash = hashClientIp(request);

  try {
    const updated = await withTransaction(async (client) => {
      const lookup = await client.query<{
        id: string;
        owner_id: string;
        organization_id: string | null;
        status: string;
        expires_at: Date;
        org_role: string | null;
      }>(
        `SELECT
           d.id,
           d.owner_id,
           d.organization_id,
           d.status,
           d.expires_at,
           om.role AS org_role
         FROM dropboxes d
         LEFT JOIN organization_members om
           ON om.organization_id = d.organization_id
          AND om.user_id = $2
          AND om.status = 'active'
         WHERE d.id = $1
         FOR UPDATE OF d`,
        [id, session.user.id],
      );

      const row = lookup.rows[0];
      if (!row) {
        throw new DropboxStatusError(404, "Dropbox not found.");
      }

      const canManage =
        row.organization_id === null
          ? row.owner_id === session.user.id
          : row.org_role === "owner" || row.org_role === "admin";
      if (!canManage) {
        throw new DropboxStatusError(404, "Dropbox not found.");
      }

      const scopeDenied = assertApiKeyOrgAccess(session, row.organization_id);
      if (scopeDenied) {
        throw new DropboxStatusError(
          403,
          "API key organization scope mismatch.",
          scopeDenied,
        );
      }

      if (row.organization_id) {
        const mfaDenied = await assertOrgMemberMfa(
          session.user.id,
          row.organization_id,
          client,
        );
        if (mfaDenied) {
          throw new DropboxStatusError(
            403,
            "Organization MFA required.",
            mfaDenied,
          );
        }
      }

      if (row.status === "closed") {
        throw new DropboxStatusError(
          409,
          "Closed File Requests cannot be reopened. Clone it to create a new link.",
        );
      }
      if (row.status === "expired" || row.expires_at.getTime() <= Date.now()) {
        throw new DropboxStatusError(
          409,
          "Expired File Requests cannot be updated. Clone it to create a new link.",
        );
      }

      await client.query(
        `UPDATE dropboxes SET status = $2 WHERE id = $1`,
        [row.id, nextStatus],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: row.organization_id ? "org" : "user",
        scopeId: row.organization_id ?? session.user.id,
        actorUserId: session.user.id,
        eventType: nextStatus === "paused" ? "dropbox.paused" : "dropbox.resumed",
        targetId: row.id,
        metadata: {
          prev_status: row.status,
          next_status: nextStatus,
        },
        ipHash,
      });

      return {
        id: row.id,
        status: nextStatus,
        live_status: computeLiveDropboxStatus({
          status: nextStatus,
          expiresAt: row.expires_at,
        }),
      };
    });

    return jsonNoStore({ ok: true, ...updated });
  } catch (err) {
    if (err instanceof DropboxStatusError) {
      if (err.overrideResponse) return err.overrideResponse;
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
