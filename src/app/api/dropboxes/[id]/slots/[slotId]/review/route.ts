import { resolveAuthContext } from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  type ChecklistSlotStatus,
  reviewChecklistSlotSchema,
} from "@/lib/dropboxes/validation";
import type { OrgRole } from "@/lib/orgs/validation";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class SlotReviewError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; slotId: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const rateLimited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.dropboxSlotReview,
  );
  if (rateLimited) return rateLimited;

  const { id: dropboxId, slotId } = await context.params;
  if (
    !transferIdSchema.safeParse(dropboxId).success ||
    !transferIdSchema.safeParse(slotId).success
  ) {
    return jsonNoStore(
      { error: "Invalid dropbox or checklist slot identifier." },
      400,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = reviewChecklistSlotSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid slot review payload.",
      },
      400,
    );
  }

  const { decision, review_note = null } = parsed.data;
  const normalizedNote =
    decision === "replacement_requested" && review_note && review_note.length > 0
      ? review_note
      : null;

  const ipHash = hashClientIp(request);

  try {
    const updatedSlot = await withTransaction(async (client) => {
      const boxRes = await client.query<{
        id: string;
        owner_id: string;
        organization_id: string | null;
      }>(
        `SELECT id, owner_id, organization_id
         FROM dropboxes
         WHERE id = $1
         LIMIT 1`,
        [dropboxId],
      );
      const box = boxRes.rows[0];
      if (!box) {
        throw new SlotReviewError(404, "Dropbox not found.");
      }
      if (
        session.authType === "api_key" &&
        session.apiKeyOrganizationId !== null &&
        box.organization_id !== session.apiKeyOrganizationId
      ) {
        throw new SlotReviewError(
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
          throw new SlotReviewError(404, "Dropbox not found.");
        }
        if (role !== "owner" && role !== "admin") {
          throw new SlotReviewError(
            403,
            "Only organization owners or admins can review checklist slots.",
          );
        }
        const mfaDenied = await assertOrgMemberMfa(
          session.user.id,
          box.organization_id,
          client,
        );
        if (mfaDenied) {
          throw new SlotReviewError(
            mfaDenied.status,
            "Organization MFA enrollment is required.",
            "ORG_MFA_REQUIRED",
          );
        }
      } else if (box.owner_id !== session.user.id) {
        throw new SlotReviewError(404, "Dropbox not found.");
      }

      const slotRes = await client.query<{
        id: string;
        slot_key: string;
        label: string;
        description: string | null;
        required: boolean;
        sort_order: number;
        status: ChecklistSlotStatus;
        latest_transfer_id: string | null;
      }>(
        `SELECT
           id,
           slot_key,
           label,
           description,
           required,
           sort_order,
           status,
           latest_transfer_id
         FROM dropbox_checklist_slots
         WHERE id = $1
           AND dropbox_id = $2
         FOR UPDATE`,
        [slotId, dropboxId],
      );
      const slot = slotRes.rows[0];
      if (!slot) {
        throw new SlotReviewError(404, "Checklist slot not found.");
      }
      if (slot.status === "pending") {
        throw new SlotReviewError(
          409,
          "Cannot review a checklist slot before a document has been uploaded.",
          "SLOT_NOT_SUBMITTED",
        );
      }

      const updateRes = await client.query<{
        reviewed_at: Date;
        updated_at: Date;
      }>(
        `UPDATE dropbox_checklist_slots
         SET status = $1,
             review_note = $2,
             reviewed_by_user_id = $3,
             reviewed_at = NOW(),
             updated_at = NOW()
         WHERE id = $4
           AND dropbox_id = $5
         RETURNING reviewed_at, updated_at`,
        [decision, normalizedNote, session.user.id, slot.id, dropboxId],
      );
      const timestamps = updateRes.rows[0]!;

      await insertGovernanceAuditEvent(client, {
        scopeType: box.organization_id ? "org" : "user",
        scopeId: box.organization_id ?? box.owner_id,
        actorUserId: session.user.id,
        eventType: "dropbox.slot_reviewed",
        targetId: slot.id,
        metadata: {
          dropbox_id: dropboxId,
          slot_id: slot.id,
          slot_key: slot.slot_key,
          decision,
          transfer_id: slot.latest_transfer_id,
        },
        ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId: box.organization_id ? null : box.owner_id,
        organizationId: box.organization_id,
        eventType: "dropbox.slot_reviewed",
        data: {
          dropbox_id: dropboxId,
          slot_id: slot.id,
          slot_key: slot.slot_key,
          decision,
          transfer_id: slot.latest_transfer_id,
          organization_id: box.organization_id,
        },
      });

      return {
        id: slot.id,
        slotKey: slot.slot_key,
        label: slot.label,
        description: slot.description,
        required: slot.required,
        sortOrder: slot.sort_order,
        status: decision as ChecklistSlotStatus,
        reviewNote: normalizedNote,
        latestTransferId: slot.latest_transfer_id,
        reviewedAt: timestamps.reviewed_at.toISOString(),
        updatedAt: timestamps.updated_at.toISOString(),
      };
    });

    return jsonNoStore({ ok: true, slot: updatedSlot });
  } catch (err) {
    if (err instanceof SlotReviewError) {
      return jsonNoStore(
        {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
        },
        err.status,
      );
    }
    throw err;
  }
}
