import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { updateDropboxChaseSchema } from "@/lib/dropboxes/validation";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import type { OrgRole } from "@/lib/orgs/validation";
import type {
  DropboxReminderScheduleStatus,
  DropboxReminderScheduleSummary,
} from "@/lib/reminders";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

class ChaseUpdateError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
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

  const rateLimited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.dropboxChaseManage,
  );
  if (rateLimited) return rateLimited;

  const { id: dropboxId } = await context.params;
  if (!transferIdSchema.safeParse(dropboxId).success) {
    return jsonNoStore({ error: "Invalid dropbox identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateDropboxChaseSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid chase update payload.",
      },
      400,
    );
  }

  const { action } = parsed.data;
  const ipHash = hashClientIp(request);

  try {
    const updated = await withTransaction(async (client) => {
      const boxRes = await client.query<{
        id: string;
        owner_id: string;
        organization_id: string | null;
        status: string;
        chase_enabled: boolean;
        chase_paused_at: Date | null;
        chase_cancelled_at: Date | null;
      }>(
        `SELECT
           id,
           owner_id,
           organization_id,
           status,
           chase_enabled,
           chase_paused_at,
           chase_cancelled_at
         FROM dropboxes
         WHERE id = $1
         FOR UPDATE`,
        [dropboxId],
      );
      const box = boxRes.rows[0];
      if (!box) {
        throw new ChaseUpdateError(404, "Dropbox not found.");
      }
      const scopeDenied = assertApiKeyOrgAccess(session, box.organization_id);
      if (scopeDenied) {
        throw new ChaseUpdateError(
          403,
          "API key is restricted to a different organization scope.",
          "API_KEY_ORG_SCOPE_MISMATCH",
        );
      }

      if (box.organization_id) {
        const memRes = await client.query<{ role: OrgRole }>(
          `SELECT role
           FROM organization_members
           WHERE organization_id = $1
             AND user_id = $2
             AND status = 'active'
           LIMIT 1`,
          [box.organization_id, session.user.id],
        );
        const role = memRes.rows[0]?.role;
        if (!role) {
          throw new ChaseUpdateError(404, "Dropbox not found.");
        }
        if (role !== "owner" && role !== "admin") {
          throw new ChaseUpdateError(
            403,
            "Only organization owners or admins can manage dropbox reminders.",
          );
        }
        const mfaDenied = await assertOrgMemberMfa(
          session.user.id,
          box.organization_id,
          client,
        );
        if (mfaDenied) {
          throw new ChaseUpdateError(
            mfaDenied.status,
            "Organization MFA enrollment is required.",
            "ORG_MFA_REQUIRED",
          );
        }
      } else if (box.owner_id !== session.user.id) {
        throw new ChaseUpdateError(404, "Dropbox not found.");
      }

      if (!box.chase_enabled) {
        throw new ChaseUpdateError(
          409,
          "Auto-Chase reminders are not enabled on this dropbox.",
          "CHASE_NOT_ENABLED",
        );
      }
      if (box.chase_cancelled_at !== null) {
        throw new ChaseUpdateError(
          409,
          "Auto-Chase reminders have already been cancelled for this dropbox.",
          "CHASE_ALREADY_CANCELLED",
        );
      }

      let suppressedOverdueCount = 0;
      if (action === "pause") {
        await client.query(
          `UPDATE dropboxes
           SET chase_paused_at = COALESCE(chase_paused_at, NOW())
           WHERE id = $1`,
          [dropboxId],
        );
      } else if (action === "resume") {
        // Guardrail 2: Suppress any pending schedules whose scheduled_for is already in the past
        // so resuming after a pause never triggers a burst of overdue reminder emails.
        const suppressedRes = await client.query<{ id: string }>(
          `UPDATE dropbox_reminder_schedules
           SET status = 'suppressed'
           WHERE dropbox_id = $1
             AND status = 'pending'
             AND scheduled_for <= NOW()
           RETURNING id`,
          [dropboxId],
        );
        suppressedOverdueCount = suppressedRes.rowCount ?? 0;

        const remainingRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM dropbox_reminder_schedules
           WHERE dropbox_id = $1
             AND status = 'pending'`,
          [dropboxId],
        );
        const remainingPending = remainingRes.rows[0]?.cnt ?? 0;

        await client.query(
          remainingPending === 0
            ? `UPDATE dropboxes
               SET chase_paused_at = NULL,
                   reminder_email = NULL,
                   reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
               WHERE id = $1`
            : `UPDATE dropboxes
               SET chase_paused_at = NULL
               WHERE id = $1`,
          [dropboxId],
        );
      } else {
        // action === "cancel": Cancel all pending schedules and scrub reminder_email immediately.
        await client.query(
          `UPDATE dropbox_reminder_schedules
           SET status = 'cancelled',
               cancelled_at = COALESCE(cancelled_at, NOW())
           WHERE dropbox_id = $1
             AND status = 'pending'`,
          [dropboxId],
        );
        await client.query(
          `UPDATE dropboxes
           SET chase_cancelled_at = NOW(),
               chase_paused_at = NULL,
               reminder_email = NULL,
               reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
           WHERE id = $1`,
          [dropboxId],
        );
      }

      const [refreshedBoxRes, refreshedSchedulesRes] = await Promise.all([
        client.query<{
          chase_enabled: boolean;
          chase_paused_at: Date | null;
          chase_cancelled_at: Date | null;
        }>(
          `SELECT chase_enabled, chase_paused_at, chase_cancelled_at
           FROM dropboxes
           WHERE id = $1`,
          [dropboxId],
        ),
        client.query<{
          id: string;
          offset_hours: number;
          scheduled_for: Date;
          status: DropboxReminderScheduleStatus;
          sent_at: Date | null;
          cancelled_at: Date | null;
        }>(
          `SELECT id, offset_hours, scheduled_for, status, sent_at, cancelled_at
           FROM dropbox_reminder_schedules
           WHERE dropbox_id = $1
           ORDER BY offset_hours DESC`,
          [dropboxId],
        ),
      ]);

      await insertGovernanceAuditEvent(client, {
        scopeType: box.organization_id ? "org" : "user",
        scopeId: box.organization_id ?? box.owner_id,
        actorUserId: session.user.id,
        eventType: "dropbox.chase_updated",
        targetId: dropboxId,
        metadata: {
          action,
          ...(action === "resume"
            ? { suppressed_overdue_count: suppressedOverdueCount }
            : {}),
        },
        ipHash,
      });

      const refreshedBox = refreshedBoxRes.rows[0]!;
      const schedules: DropboxReminderScheduleSummary[] =
        refreshedSchedulesRes.rows.map((s) => ({
          id: s.id,
          offsetHours: s.offset_hours,
          scheduledFor: s.scheduled_for.toISOString(),
          status: s.status,
          sentAt: s.sent_at ? s.sent_at.toISOString() : null,
          cancelledAt: s.cancelled_at ? s.cancelled_at.toISOString() : null,
        }));

      return {
        id: dropboxId,
        chase_enabled: refreshedBox.chase_enabled,
        chase_paused_at: refreshedBox.chase_paused_at
          ? refreshedBox.chase_paused_at.toISOString()
          : null,
        chase_cancelled_at: refreshedBox.chase_cancelled_at
          ? refreshedBox.chase_cancelled_at.toISOString()
          : null,
        reminder_schedules: schedules,
      };
    });

    return jsonNoStore(updated);
  } catch (err) {
    if (err instanceof ChaseUpdateError) {
      return jsonNoStore(
        { error: err.message, ...(err.code ? { code: err.code } : {}) },
        err.status,
      );
    }
    throw err;
  }
}
