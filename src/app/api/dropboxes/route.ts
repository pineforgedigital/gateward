import { resolveAuthContext } from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { loadOwnerDropboxesWorkspace } from "@/lib/dropboxes/queries";
import {
  type ChecklistSlotStatus,
  computeLiveDropboxStatus,
  createDropboxSchema,
  type DropboxChecklistSlotOwner,
  parseStoredIntakeSchema,
} from "@/lib/dropboxes/validation";
import {
  checkDropboxCreateEntitlement,
  checkOrgCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { normalizePlanTier } from "@/lib/entitlements/plans";
import {
  evaluateDropboxAgainstPolicy,
  getOrgPolicy,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { validateMatterAttachment } from "@/lib/matters/server";
import type { OrgRole } from "@/lib/orgs/validation";
import {
  enqueueExpiryReminderJob,
  validateReminderConfig,
} from "@/lib/reminders";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

class DropboxBatchError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface CreatedDropboxRow {
  id: string;
  title: string;
  matter_id: string | null;
  organization_id: string | null;
  quorum_threshold: number | null;
  listed_on_portal: boolean;
  max_size_bytes: string;
  max_submissions: number;
  submission_count: number;
  intake_schema_json: unknown;
  status: string;
  expires_at: Date;
  created_at: Date;
}

interface TeamOrgLookupRow {
  id: string;
  name: string;
  owner_plan_tier: string;
  member_role: OrgRole | null;
  active_recipient_count: number;
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const workspace = await loadOwnerDropboxesWorkspace(session.user.id);
  return jsonNoStore({
    dropboxes: workspace.dropboxes,
    inbound_transfers: workspace.inboundTransfers,
    active_organizations: workspace.activeOrganizations,
    account_keys: workspace.accountKeys,
  });
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createDropboxSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid dropbox parameters.",
      },
      400,
    );
  }

  const {
    title,
    organization_id,
    matter_id = null,
    batch_id = null,
    quorum_threshold,
    listed_on_portal = false,
    reminder_email = null,
    reminder_offset_hours = null,
    max_size_bytes,
    max_submissions,
    ttl_seconds,
    intake_schema,
    checklist_slots,
  } = parsed.data;

  const reminderConfig = validateReminderConfig({
    reminderEmail: reminder_email,
    reminderOffsetHours: reminder_offset_hours,
    ttlSeconds: ttl_seconds,
  });
  if (!reminderConfig.ok) {
    return jsonNoStore(
      {
        error: reminderConfig.error,
        code: "INVALID_REMINDER_CONFIG",
      },
      400,
    );
  }

  const normalizedIntakeJson =
    intake_schema && intake_schema.length > 0
      ? JSON.stringify(intake_schema)
      : null;

  const orgId = organization_id ?? null;
  const normalizedQuorumThreshold = orgId ? (quorum_threshold ?? null) : null;
  let organizationName: string | null = null;
  let memberRole: OrgRole | null = null;
  let activeRecipientCount: number | null = null;

  if (orgId) {
    const orgRes = await query<TeamOrgLookupRow>(
      `SELECT
         o.id,
         o.name,
         owner_u.plan_tier AS owner_plan_tier,
         om.role AS member_role,
         (
           SELECT COUNT(*)::int
           FROM organization_members m2
           WHERE m2.organization_id = o.id
             AND m2.status = 'active'
         ) AS active_recipient_count
       FROM organizations o
       JOIN users owner_u ON owner_u.id = o.owner_id
       LEFT JOIN organization_members om
         ON om.organization_id = o.id
        AND om.user_id = $2
        AND om.status = 'active'
       WHERE o.id = $1
       LIMIT 1`,
      [orgId, session.user.id],
    );
    const orgRow = orgRes.rows[0];
    if (!orgRow || !orgRow.member_role) {
      return jsonNoStore(
        { error: "Active organization membership is required to create a team dropbox." },
        403,
      );
    }

    if (
      listed_on_portal &&
      orgRow.member_role !== "owner" &&
      orgRow.member_role !== "admin"
    ) {
      return jsonNoStore(
        {
          error:
            "Only organization owners or admins can list a dropbox on the Firm Portal.",
        },
        403,
      );
    }

    const ownerTier = normalizePlanTier(orgRow.owner_plan_tier);
    const teamViolation = checkOrgCreateEntitlement(ownerTier);
    if (teamViolation) {
      return planUpgradeRequiredResponse(teamViolation);
    }

    const activeOrgBoxes = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM dropboxes
       WHERE organization_id = $1
         AND status = 'active'
         AND expires_at > NOW()`,
      [orgId],
    );

    const boxViolation = checkDropboxCreateEntitlement(ownerTier, {
      maxSizeBytes: max_size_bytes,
      ttlSeconds: ttl_seconds,
      currentActiveDropboxes: activeOrgBoxes.rows[0]?.count ?? 0,
    });
    if (boxViolation) {
      return planUpgradeRequiredResponse(boxViolation);
    }

    const orgPolicy = await getOrgPolicy(orgId);
    const policyCheck = evaluateDropboxAgainstPolicy(orgPolicy, ttl_seconds);
    if (!policyCheck.ok) {
      return policyViolationResponse(policyCheck.violation);
    }

    if (
      normalizedQuorumThreshold !== null &&
      orgRow.active_recipient_count < normalizedQuorumThreshold
    ) {
      return jsonNoStore(
        {
          error: `Quorum threshold (${normalizedQuorumThreshold}) exceeds active team members (${orgRow.active_recipient_count}).`,
        },
        400,
      );
    }

    organizationName = orgRow.name;
    memberRole = orgRow.member_role;
    activeRecipientCount = orgRow.active_recipient_count;
  } else {
    const activeRes = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM dropboxes
       WHERE owner_id = $1
         AND organization_id IS NULL
         AND status = 'active'
         AND expires_at > NOW()`,
      [session.user.id],
    );
    const violation = checkDropboxCreateEntitlement(session.user.planTier, {
      maxSizeBytes: max_size_bytes,
      ttlSeconds: ttl_seconds,
      currentActiveDropboxes: activeRes.rows[0]?.count ?? 0,
    });
    if (violation) {
      return planUpgradeRequiredResponse(violation);
    }
  }

  let resolvedMatterId: string | null = null;
  if (matter_id) {
    const matterCheck = await validateMatterAttachment({
      matterId: matter_id,
      userId: session.user.id,
      targetOrgId: orgId,
    });
    if (!matterCheck.ok) {
      return jsonNoStore({ error: matterCheck.error }, matterCheck.status);
    }
    resolvedMatterId = matterCheck.matter.id;
  }

  const effectiveListedOnPortal = Boolean(orgId && listed_on_portal);

  let createdData:
    | {
        row: CreatedDropboxRow;
        checklistSlots: DropboxChecklistSlotOwner[];
      }
    | undefined;
  try {
    createdData = await withTransaction(async (client) => {
      let resolvedBatchId: string | null = null;
      if (batch_id) {
        const batchRes = await client.query<{
          id: string;
          creator_user_id: string;
          organization_id: string | null;
          matter_id: string | null;
          mode: string;
          status: string;
          recipient_count: number;
          existing_count: number;
        }>(
          `SELECT
             b.id,
             b.creator_user_id,
             b.organization_id,
             b.matter_id,
             b.mode,
             b.status,
             b.recipient_count,
             (SELECT COUNT(*)::int FROM dropboxes d2 WHERE d2.batch_id = b.id) AS existing_count
           FROM dispatch_batches b
           WHERE b.id = $1
           FOR UPDATE OF b`,
          [batch_id],
        );
        const batch = batchRes.rows[0];
        if (!batch || batch.creator_user_id !== session.user.id) {
          throw new DropboxBatchError(404, "Dispatch batch not found.");
        }
        if (batch.mode !== "dropbox_invite") {
          throw new DropboxBatchError(
            400,
            "Dispatch batch mode does not accept per-client dropboxes.",
          );
        }
        if (batch.status !== "active") {
          throw new DropboxBatchError(
            409,
            "Dispatch batch has already been revoked.",
          );
        }
        if ((batch.organization_id ?? null) !== (orgId ?? null)) {
          throw new DropboxBatchError(
            400,
            "Dropbox organization scope does not match dispatch batch scope.",
          );
        }
        if ((batch.matter_id ?? null) !== (resolvedMatterId ?? null)) {
          throw new DropboxBatchError(
            400,
            "Dropbox matter_id does not match dispatch batch matter.",
          );
        }
        if (batch.existing_count >= batch.recipient_count) {
          throw new DropboxBatchError(
            409,
            "Dispatch batch dropbox capacity has been reached.",
          );
        }
        resolvedBatchId = batch.id;
      }

      const result = await client.query<CreatedDropboxRow>(
        `INSERT INTO dropboxes (
           owner_id,
           organization_id,
           matter_id,
           batch_id,
           quorum_threshold,
           listed_on_portal,
           title,
           max_size_bytes,
           max_submissions,
           intake_schema_json,
           reminder_email,
           reminder_offset_hours,
           status,
           expires_at
         )
         VALUES (
           $1,
           $2,
           $3,
           $4,
           $5,
           $6,
           $7,
           $8,
           $9,
           $10::jsonb,
           $11,
           $12,
           'active',
           NOW() + make_interval(secs => $13)
         )
         RETURNING
           id,
           title,
           matter_id,
           organization_id,
           quorum_threshold,
           listed_on_portal,
           max_size_bytes,
           max_submissions,
           submission_count,
           intake_schema_json,
           status,
           expires_at,
           created_at`,
        [
          session.user.id,
          orgId,
          resolvedMatterId,
          resolvedBatchId,
          normalizedQuorumThreshold,
          effectiveListedOnPortal,
          title,
          max_size_bytes,
          max_submissions,
          normalizedIntakeJson,
          reminderConfig.email,
          reminderConfig.offsetHours,
          ttl_seconds,
        ],
      );
      const insertedRow = result.rows[0];
      if (!insertedRow) {
        return undefined;
      }

      const insertedSlots: DropboxChecklistSlotOwner[] = [];
      if (checklist_slots && checklist_slots.length > 0) {
        for (let idx = 0; idx < checklist_slots.length; idx++) {
          const slot = checklist_slots[idx]!;
          const slotRes = await client.query<{
            id: string;
            slot_key: string;
            label: string;
            description: string | null;
            required: boolean;
            sort_order: number;
            status: ChecklistSlotStatus;
            latest_transfer_id: string | null;
            review_note: string | null;
            reviewed_at: Date | null;
            updated_at: Date;
          }>(
            `INSERT INTO dropbox_checklist_slots (
               dropbox_id,
               slot_key,
               label,
               description,
               required,
               sort_order
             )
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING
               id,
               slot_key,
               label,
               description,
               required,
               sort_order,
               status,
               latest_transfer_id,
               review_note,
               reviewed_at,
               updated_at`,
            [
              insertedRow.id,
              slot.slot_key,
              slot.label,
              slot.description?.trim() ? slot.description.trim() : null,
              slot.required,
              idx,
            ],
          );
          const s = slotRes.rows[0];
          if (s) {
            insertedSlots.push({
              id: s.id,
              slotKey: s.slot_key,
              label: s.label,
              description: s.description,
              required: s.required,
              sortOrder: s.sort_order,
              status: s.status,
              reviewNote: s.review_note,
              latestTransferId: s.latest_transfer_id,
              reviewedAt: s.reviewed_at ? s.reviewed_at.toISOString() : null,
              updatedAt: s.updated_at.toISOString(),
            });
          }
        }
      }

      return { row: insertedRow, checklistSlots: insertedSlots };
    });
  } catch (err) {
    if (err instanceof DropboxBatchError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
  const row = createdData?.row;
  const createdChecklistSlots = createdData?.checklistSlots ?? [];
  if (!row) {
    return jsonNoStore({ error: "Failed to create dropbox." }, 500);
  }

  if (reminderConfig.enabled) {
    await enqueueExpiryReminderJob({
      targetKind: "dropbox",
      targetId: row.id,
      expiresAt: row.expires_at,
      offsetHours: reminderConfig.offsetHours,
    }).catch(() => undefined);
  }

  return jsonNoStore(
    {
      dropbox: {
        id: row.id,
        title: row.title,
        matterId: row.matter_id,
        organizationId: row.organization_id,
        organizationName,
        memberRole,
        listedOnPortal: row.listed_on_portal,
        activeRecipientCount,
        quorumThreshold: row.quorum_threshold,
        maxSizeBytes: Number(row.max_size_bytes),
        maxSubmissions: row.max_submissions,
        submissionCount: row.submission_count,
        intakeSchema: parseStoredIntakeSchema(row.intake_schema_json),
        ...(createdChecklistSlots.length > 0
          ? { checklistSlots: createdChecklistSlots }
          : {}),
        status: row.status,
        liveStatus: computeLiveDropboxStatus({
          status: row.status,
          expiresAt: row.expires_at,
        }),
        expiresAt: row.expires_at.toISOString(),
        createdAt: row.created_at.toISOString(),
      },
    },
    201,
  );
}
