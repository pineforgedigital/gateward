import { randomUUID } from "node:crypto";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  cloneDropboxSchema,
  computeLiveDropboxStatus,
  DEFAULT_DROPBOX_TTL_SECONDS,
  parseStoredIntakeSchema,
} from "@/lib/dropboxes/validation";
import {
  checkDropboxCreateEntitlement,
  checkOrgCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import {
  getPlanLimits,
  normalizePlanTier,
  resolveEffectivePlanTier,
} from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import {
  evaluateDropboxAgainstPolicy,
  getOrgPolicy,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface SourceDropboxRow {
  id: string;
  owner_id: string;
  organization_id: string | null;
  title: string;
  max_size_bytes: string;
  max_submissions: number;
  intake_schema_json: unknown;
  quorum_threshold: number | null;
  matter_id: string | null;
  listed_on_portal: boolean;
  allow_partial_submission: boolean;
  rename_pattern: string | null;
  expires_at: Date;
  created_at: Date;
  org_name: string | null;
  owner_plan_tier: string | null;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
  member_role: string | null;
  active_recipient_count: number | null;
}

interface SourceSlotRow {
  slot_key: string;
  label: string;
  description: string | null;
  instructions: string | null;
  accepted_extensions: string[] | null;
  strict_extensions: boolean;
  rename_pattern: string | null;
  required: boolean;
  sort_order: number;
}

export async function POST(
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

  let rawBody: unknown = {};
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      rawBody = JSON.parse(text);
    }
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = cloneDropboxSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid clone parameters.",
      },
      400,
    );
  }

  const srcRes = await query<SourceDropboxRow>(
    `SELECT
       d.id,
       d.owner_id,
       d.organization_id,
       d.title,
       d.max_size_bytes,
       d.max_submissions,
       d.intake_schema_json,
       d.quorum_threshold,
       d.matter_id,
       d.listed_on_portal,
       d.allow_partial_submission,
       d.rename_pattern,
       d.expires_at,
       d.created_at,
       o.name AS org_name,
       owner_u.plan_tier AS owner_plan_tier,
       owner_u.plan_override_tier AS owner_plan_override_tier,
       owner_u.plan_override_expires_at AS owner_plan_override_expires_at,
       om.role AS member_role,
       CASE
         WHEN d.organization_id IS NULL THEN NULL
         ELSE (
           SELECT COUNT(*)::int
           FROM organization_members m2
           WHERE m2.organization_id = d.organization_id
             AND m2.status = 'active'
         )
       END AS active_recipient_count
     FROM dropboxes d
     LEFT JOIN organizations o ON o.id = d.organization_id
     LEFT JOIN users owner_u ON owner_u.id = o.owner_id
     LEFT JOIN organization_members om
       ON om.organization_id = d.organization_id
      AND om.user_id = $2
      AND om.status = 'active'
     WHERE d.id = $1
     LIMIT 1`,
    [id, session.user.id],
  );

  const src = srcRes.rows[0];
  if (!src) {
    return jsonNoStore({ error: "Dropbox not found." }, 404);
  }

  const canAccess =
    src.organization_id === null
      ? src.owner_id === session.user.id
      : Boolean(src.member_role);
  if (!canAccess) {
    return jsonNoStore({ error: "Dropbox not found." }, 404);
  }

  const scopeDenied = assertApiKeyOrgAccess(session, src.organization_id);
  if (scopeDenied) return scopeDenied;

  if (src.organization_id) {
    const mfaDenied = await assertOrgMemberMfa(
      session.user.id,
      src.organization_id,
    );
    if (mfaDenied) return mfaDenied;
  }

  const orgId = src.organization_id;
  const isAdmin = src.member_role === "owner" || src.member_role === "admin";
  const listedOnPortal = orgId && isAdmin ? src.listed_on_portal : false;

  const originalDurationSeconds = Math.max(
    3600,
    Math.round((src.expires_at.getTime() - src.created_at.getTime()) / 1000),
  );

  let effectiveTier = normalizePlanTier(session.user.planTier);
  let policyMaxTtlSeconds: number | null = null;
  if (orgId) {
    effectiveTier = resolveEffectivePlanTier(
      src.owner_plan_tier,
      src.owner_plan_override_tier,
      src.owner_plan_override_expires_at,
    );
    const teamViolation = checkOrgCreateEntitlement(effectiveTier);
    if (teamViolation) return planUpgradeRequiredResponse(teamViolation);

    const orgPolicy = await getOrgPolicy(orgId);
    policyMaxTtlSeconds = orgPolicy.maxTtlSeconds;
  }

  const tierMaxTtl = getPlanLimits(effectiveTier).maxTtlSeconds;
  const maxAllowedTtl = Math.min(
    tierMaxTtl,
    policyMaxTtlSeconds ?? tierMaxTtl,
  );
  const requestedTtl =
    parsed.data.ttl_seconds ??
    Math.min(originalDurationSeconds || DEFAULT_DROPBOX_TTL_SECONDS, maxAllowedTtl);
  const clampedSizeBytes = Math.min(
    Number(src.max_size_bytes),
    getPlanLimits(effectiveTier).maxTransferSizeBytes,
  );

  if (orgId) {
    const orgPolicy = await getOrgPolicy(orgId);
    const policyCheck = evaluateDropboxAgainstPolicy(orgPolicy, requestedTtl);
    if (!policyCheck.ok) {
      return policyViolationResponse(policyCheck.violation);
    }

    const activeOrgBoxes = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM dropboxes
       WHERE organization_id = $1
         AND status IN ('active', 'paused')
         AND expires_at > NOW()`,
      [orgId],
    );
    const boxViolation = checkDropboxCreateEntitlement(effectiveTier, {
      maxSizeBytes: clampedSizeBytes,
      ttlSeconds: requestedTtl,
      currentActiveDropboxes: activeOrgBoxes.rows[0]?.count ?? 0,
    });
    if (boxViolation) return planUpgradeRequiredResponse(boxViolation);
  } else {
    const activePersonalBoxes = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM dropboxes
       WHERE owner_id = $1
         AND organization_id IS NULL
         AND status IN ('active', 'paused')
         AND expires_at > NOW()`,
      [session.user.id],
    );
    const boxViolation = checkDropboxCreateEntitlement(effectiveTier, {
      maxSizeBytes: clampedSizeBytes,
      ttlSeconds: requestedTtl,
      currentActiveDropboxes: activePersonalBoxes.rows[0]?.count ?? 0,
    });
    if (boxViolation) return planUpgradeRequiredResponse(boxViolation);
  }

  const clonedTitle = (parsed.data.title ?? `${src.title} (Copy)`).slice(0, 120);
  const expiresAt = new Date(Date.now() + requestedTtl * 1000);
  const ipHash = hashClientIp(request);

  const slotsRes = await query<SourceSlotRow>(
    `SELECT
       slot_key,
       label,
       description,
       instructions,
       accepted_extensions,
       strict_extensions,
       rename_pattern,
       required,
       sort_order
     FROM dropbox_checklist_slots
     WHERE dropbox_id = $1
     ORDER BY sort_order ASC, created_at ASC`,
    [src.id],
  );

  let clonedMatterId: string | null = src.matter_id;
  if (clonedMatterId) {
    const matterStatusRes = await query<{ status: string }>(
      `SELECT status
       FROM matters
       WHERE id = $1
       LIMIT 1`,
      [clonedMatterId],
    );
    if (matterStatusRes.rows[0]?.status !== "active") {
      clonedMatterId = null;
    }
  }

  const created = await withTransaction(async (client) => {
    const insertRes = await client.query<{
      id: string;
      created_at: Date;
    }>(
      `INSERT INTO dropboxes (
         owner_id,
         organization_id,
         matter_id,
         quorum_threshold,
         listed_on_portal,
         allow_partial_submission,
         rename_pattern,
         title,
         max_size_bytes,
         max_submissions,
         intake_schema_json,
         status,
         expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, 'active', $12)
       RETURNING id, created_at`,
      [
        session.user.id,
        orgId,
        clonedMatterId,
        orgId ? src.quorum_threshold : null,
        listedOnPortal,
        src.allow_partial_submission,
        src.rename_pattern,
        clonedTitle,
        clampedSizeBytes,
        src.max_submissions,
        src.intake_schema_json ? JSON.stringify(src.intake_schema_json) : null,
        expiresAt,
      ],
    );
    const newRow = insertRes.rows[0]!;

    const clonedSlots = [];
    for (const slot of slotsRes.rows) {
      const slotId = randomUUID();
      await client.query(
        `INSERT INTO dropbox_checklist_slots (
           id,
           dropbox_id,
           slot_key,
           label,
           description,
           instructions,
           accepted_extensions,
           strict_extensions,
           rename_pattern,
           required,
           sort_order,
           status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10, $11, 'pending')`,
        [
          slotId,
          newRow.id,
          slot.slot_key,
          slot.label,
          slot.description,
          slot.instructions,
          slot.accepted_extensions ?? [],
          slot.strict_extensions,
          slot.rename_pattern,
          slot.required,
          slot.sort_order,
        ],
      );
      clonedSlots.push({
        id: slotId,
        slotKey: slot.slot_key,
        label: slot.label,
        description: slot.description,
        instructions: slot.instructions,
        acceptedExtensions: slot.accepted_extensions ?? [],
        strictExtensions: slot.strict_extensions,
        renamePattern: slot.rename_pattern,
        required: slot.required,
        sortOrder: slot.sort_order,
        status: "pending" as const,
        latestTransferId: null,
        reviewNote: null,
        reviewedAt: null,
        updatedAt: newRow.created_at.toISOString(),
      });
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: orgId ? "org" : "user",
      scopeId: orgId ?? session.user.id,
      actorUserId: session.user.id,
      eventType: "dropbox.cloned",
      targetId: newRow.id,
      metadata: {
        source_dropbox_id: src.id,
        checklist_slot_count: clonedSlots.length,
      },
      ipHash,
    });

    return { newRow, clonedSlots };
  });

  return jsonNoStore(
    {
      dropbox: {
        id: created.newRow.id,
        title: clonedTitle,
        matterId: clonedMatterId,
        organizationId: orgId,
        organizationName: src.org_name,
        memberRole: src.member_role,
        listedOnPortal,
        allowPartialSubmission: src.allow_partial_submission,
        allow_partial_submission: src.allow_partial_submission,
        renamePattern: src.rename_pattern,
        chaseEnabled: false,
        chasePausedAt: null,
        chaseCancelledAt: null,
        reminderSchedules: [],
        activeRecipientCount: src.active_recipient_count,
        quorumThreshold: orgId ? src.quorum_threshold : null,
        maxSizeBytes: clampedSizeBytes,
        maxSubmissions: src.max_submissions,
        submissionCount: 0,
        intakeSchema: parseStoredIntakeSchema(src.intake_schema_json),
        checklistSlots: created.clonedSlots,
        status: "active",
        liveStatus: computeLiveDropboxStatus({ status: "active", expiresAt }),
        expiresAt: expiresAt.toISOString(),
        createdAt: created.newRow.created_at.toISOString(),
      },
    },
    201,
  );
}
