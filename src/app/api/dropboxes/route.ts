import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
  resolveScopedTargetOrgId,
} from "@/lib/auth/context";
import { enforceWorkspaceWritesOpen } from "@/lib/operator/auth";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { query, withTransaction } from "@/lib/db";
import { normalizeAcceptedExtensions } from "@/lib/dropboxes/format-hints";
import { loadOwnerDropboxesWorkspace } from "@/lib/dropboxes/queries";
import {
  type ChecklistSlotStatus,
  computeLiveDropboxStatus,
  createDropboxSchema,
  type DropboxChecklistSlotOwner,
  parseStoredIntakeSchema,
} from "@/lib/dropboxes/validation";
import {
  checkDropboxChaseEntitlement,
  checkDropboxCreateEntitlement,
  checkOrgCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import {
  evaluateDropboxAgainstPolicy,
  getOrgPolicy,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { validateMatterAttachment } from "@/lib/matters/server";
import type { OrgRole } from "@/lib/orgs/validation";
import {
  type DropboxReminderScheduleStatus,
  type DropboxReminderScheduleSummary,
  enqueueDropboxScheduleReminderJob,
  validateDropboxReminderSchedule,
} from "@/lib/reminders";
import { hashClientIp } from "@/lib/security/ip-hash";
import { classifyAccountMaturityBand } from "@/lib/sentinel/baselines";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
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
  allow_partial_submission: boolean;
  rename_pattern: string | null;
  chase_enabled: boolean;
  chase_paused_at: Date | null;
  chase_cancelled_at: Date | null;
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
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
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
  const scopedOrgId = session.apiKeyOrganizationId;
  return jsonNoStore({
    dropboxes: scopedOrgId
      ? workspace.dropboxes.filter((d) => d.organizationId === scopedOrgId)
      : workspace.dropboxes,
    inbound_transfers: scopedOrgId
      ? workspace.inboundTransfers.filter(
          (t) => t.organizationId === scopedOrgId,
        )
      : workspace.inboundTransfers,
    active_organizations: scopedOrgId
      ? workspace.activeOrganizations.filter((o) => o.id === scopedOrgId)
      : workspace.activeOrganizations,
    account_keys: workspace.accountKeys,
  });
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const writesPaused = await enforceWorkspaceWritesOpen(request);
  if (writesPaused) {
    return writesPaused;
  }
  const session = authResult.auth;

  const clientIpHash = hashClientIp(request);
  const actorCtx = {
    userId: session.user.id,
    email: session.user.email,
    emailVerifiedAt: session.user.emailVerifiedAt,
  };
  const containmentHit = await checkActiveSentinelContainment({
    targetType: "user",
    targetId: session.user.id,
    actions: ["link_creation_pause"],
    actor: actorCtx,
  });
  if (containmentHit) {
    return sentinelContainmentResponse(containmentHit);
  }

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
    allow_partial_submission = true,
    rename_pattern = null,
    reminder_email = null,
    reminder_offset_hours = null,
    reminder_offsets_hours = null,
    max_size_bytes,
    max_submissions,
    ttl_seconds,
    intake_schema,
    checklist_slots,
  } = parsed.data;

  const reminderConfig = validateDropboxReminderSchedule({
    reminderEmail: reminder_email,
    reminderOffsetsHours: reminder_offsets_hours,
    legacyOffsetHours: reminder_offset_hours,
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
  const normalizedDropboxRenamePattern = rename_pattern?.trim() || null;

  const normalizedIntakeJson =
    intake_schema && intake_schema.length > 0
      ? JSON.stringify(intake_schema)
      : null;

  const orgId = resolveScopedTargetOrgId(session, organization_id);
  const scopeDenied = assertApiKeyOrgAccess(session, orgId);
  if (scopeDenied) return scopeDenied;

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
         owner_u.plan_override_tier AS owner_plan_override_tier,
         owner_u.plan_override_expires_at AS owner_plan_override_expires_at,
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

    const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId);
    if (mfaDenied) return mfaDenied;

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

    const ownerTier = resolveEffectivePlanTier(
      orgRow.owner_plan_tier,
      orgRow.owner_plan_override_tier,
      orgRow.owner_plan_override_expires_at,
    );
    const teamViolation = checkOrgCreateEntitlement(ownerTier);
    if (teamViolation) {
      return planUpgradeRequiredResponse(teamViolation);
    }

    const activeOrgBoxes = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM dropboxes
       WHERE organization_id = $1
         AND status IN ('active', 'paused')
         AND expires_at > NOW()`,
      [orgId],
    );

    const boxViolation = checkDropboxCreateEntitlement(ownerTier, {
      maxSizeBytes: max_size_bytes,
      ttlSeconds: ttl_seconds,
      currentActiveDropboxes: activeOrgBoxes.rows[0]?.count ?? 0,
    });
    if (boxViolation) {
      void emitSentinelSignal({
        signalType: "quota.exceeded",
        severity: "low",
        routeKey: "POST /api/dropboxes",
        statusCode: 403,
        ruleKey: "quota.storage_burst",
        actor: actorCtx,
        orgId: orgId,
        ipHash: clientIpHash,
        targetType: "user",
        targetId: session.user.id,
        byteCount: max_size_bytes,
        planTier: ownerTier,
        maturityBand: classifyAccountMaturityBand(
          new Date(session.user.createdAt),
        ),
        metadata: { reason: boxViolation.code },
      }).catch(() => undefined);
      return planUpgradeRequiredResponse(boxViolation);
    }

    if (reminderConfig.enabled) {
      const chaseViolation = checkDropboxChaseEntitlement(
        ownerTier,
        reminderConfig.offsetsHours.length,
      );
      if (chaseViolation) {
        return planUpgradeRequiredResponse(chaseViolation);
      }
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
         AND status IN ('active', 'paused')
         AND expires_at > NOW()`,
      [session.user.id],
    );
    const violation = checkDropboxCreateEntitlement(session.user.planTier, {
      maxSizeBytes: max_size_bytes,
      ttlSeconds: ttl_seconds,
      currentActiveDropboxes: activeRes.rows[0]?.count ?? 0,
    });
    if (violation) {
      void emitSentinelSignal({
        signalType: "quota.exceeded",
        severity: "low",
        routeKey: "POST /api/dropboxes",
        statusCode: 403,
        ruleKey: "quota.storage_burst",
        actor: actorCtx,
        ipHash: clientIpHash,
        targetType: "user",
        targetId: session.user.id,
        byteCount: max_size_bytes,
        planTier: session.user.planTier,
        maturityBand: classifyAccountMaturityBand(
          new Date(session.user.createdAt),
        ),
        metadata: { reason: violation.code },
      }).catch(() => undefined);
      return planUpgradeRequiredResponse(violation);
    }

    if (reminderConfig.enabled) {
      const chaseViolation = checkDropboxChaseEntitlement(
        session.user.planTier,
        reminderConfig.offsetsHours.length,
      );
      if (chaseViolation) {
        return planUpgradeRequiredResponse(chaseViolation);
      }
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
        reminderSchedules: DropboxReminderScheduleSummary[];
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
           allow_partial_submission,
           rename_pattern,
           chase_enabled,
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
           $10,
           $11,
           $12,
           $13::jsonb,
           $14,
           $15,
           'active',
           NOW() + make_interval(secs => $16)
         )
         RETURNING
           id,
           title,
           matter_id,
           organization_id,
           quorum_threshold,
           listed_on_portal,
           allow_partial_submission,
           rename_pattern,
           chase_enabled,
           chase_paused_at,
           chase_cancelled_at,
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
          allow_partial_submission,
          normalizedDropboxRenamePattern,
          reminderConfig.enabled,
          title,
          max_size_bytes,
          max_submissions,
          normalizedIntakeJson,
          reminderConfig.email,
          reminderConfig.enabled ? reminderConfig.offsetsHours[0] ?? null : null,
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
            instructions: string | null;
            accepted_extensions: string[] | null;
            strict_extensions: boolean;
            rename_pattern: string | null;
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
               instructions,
               accepted_extensions,
               strict_extensions,
               rename_pattern,
               required,
               sort_order
             )
             VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8, $9, $10)
             RETURNING
               id,
               slot_key,
               label,
               description,
               instructions,
               accepted_extensions,
               strict_extensions,
               rename_pattern,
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
              slot.instructions?.trim() ? slot.instructions.trim() : null,
              normalizeAcceptedExtensions(slot.accepted_extensions),
              Boolean(slot.strict_extensions),
              slot.rename_pattern?.trim() ? slot.rename_pattern.trim() : null,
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
              instructions: s.instructions,
              acceptedExtensions: s.accepted_extensions ?? [],
              strictExtensions: s.strict_extensions,
              renamePattern: s.rename_pattern,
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

      const insertedSchedules: DropboxReminderScheduleSummary[] = [];
      if (reminderConfig.enabled) {
        for (const offsetHours of reminderConfig.offsetsHours) {
          const scheduledFor = new Date(
            insertedRow.expires_at.getTime() - offsetHours * 3600 * 1000,
          );
          const schedRes = await client.query<{
            id: string;
            offset_hours: number;
            scheduled_for: Date;
            status: DropboxReminderScheduleStatus;
            sent_at: Date | null;
            cancelled_at: Date | null;
          }>(
            `INSERT INTO dropbox_reminder_schedules (
               dropbox_id,
               offset_hours,
               scheduled_for,
               status
             )
             VALUES ($1, $2, $3, 'pending')
             RETURNING id, offset_hours, scheduled_for, status, sent_at, cancelled_at`,
            [insertedRow.id, offsetHours, scheduledFor.toISOString()],
          );
          const sched = schedRes.rows[0];
          if (sched) {
            insertedSchedules.push({
              id: sched.id,
              offsetHours: sched.offset_hours,
              scheduledFor: sched.scheduled_for.toISOString(),
              status: sched.status,
              sentAt: sched.sent_at ? sched.sent_at.toISOString() : null,
              cancelledAt: sched.cancelled_at
                ? sched.cancelled_at.toISOString()
                : null,
            });
          }
        }
      }

      return {
        row: insertedRow,
        checklistSlots: insertedSlots,
        reminderSchedules: insertedSchedules,
      };
    });
  } catch (err) {
    if (err instanceof DropboxBatchError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
  const row = createdData?.row;
  const createdChecklistSlots = createdData?.checklistSlots ?? [];
  const createdSchedules = createdData?.reminderSchedules ?? [];
  if (!row) {
    return jsonNoStore({ error: "Failed to create dropbox." }, 500);
  }

  for (const sched of createdSchedules) {
    await enqueueDropboxScheduleReminderJob({
      dropboxId: row.id,
      scheduleId: sched.id,
      scheduledFor: new Date(sched.scheduledFor),
    }).catch(() => undefined);
  }

  void emitSentinelSignal({
    signalType: "transfer.created",
    severity: "info",
    routeKey: "POST /api/dropboxes",
    statusCode: 201,
    ruleKey: "transfer.velocity_spike",
    actor: actorCtx,
    orgId: row.organization_id,
    ipHash: clientIpHash,
    targetType: "user",
    targetId: session.user.id,
    byteCount: max_size_bytes,
    planTier: session.user.planTier,
    maturityBand: classifyAccountMaturityBand(
      new Date(session.user.createdAt),
    ),
    metadata: {
      resource_kind: "dropbox",
      plan_tier: session.user.planTier,
    },
  }).catch(() => undefined);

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
        allowPartialSubmission: row.allow_partial_submission,
        allow_partial_submission: row.allow_partial_submission,
        renamePattern: row.rename_pattern,
        chaseEnabled: row.chase_enabled,
        chasePausedAt: row.chase_paused_at
          ? row.chase_paused_at.toISOString()
          : null,
        chaseCancelledAt: row.chase_cancelled_at
          ? row.chase_cancelled_at.toISOString()
          : null,
        reminderSchedules: createdSchedules,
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
