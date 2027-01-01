import { randomUUID } from "node:crypto";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
  resolveScopedTargetOrgId,
} from "@/lib/auth/context";
import {
  type BatchStatus,
  type BatchStatusCounts,
  type BatchSummaryItem,
  createBatchSchema,
} from "@/lib/batches/validation";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  checkBatchCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import {
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";
import { validateMatterAttachment } from "@/lib/matters/server";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { enforceWorkspaceWritesOpen } from "@/lib/operator/auth";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { computeLiveTransferStatus } from "@/lib/transfers/status";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

interface BatchDbRow {
  id: string;
  creator_user_id: string;
  organization_id: string | null;
  organization_name: string | null;
  matter_id: string | null;
  target_dropbox_id: string | null;
  mode: "transfer" | "dropbox_invite";
  encrypted_batch_label: Buffer | null;
  recipient_count: number;
  dispatched_count: number;
  status: BatchStatus;
  created_at: Date;
  revoked_at: Date | null;
}

interface BatchTransferStatsRow {
  batch_id: string;
  status: string;
  download_count: number;
  expires_at: Date;
  is_attested: boolean;
}

interface BatchDropboxStatsRow {
  batch_id: string;
  submission_count: number;
}

function emptyCounts(): BatchStatusCounts {
  return {
    totalTransfers: 0,
    pending: 0,
    active: 0,
    viewed: 0,
    attested: 0,
    burned: 0,
    expired: 0,
    totalDropboxes: 0,
    dropboxSubmissions: 0,
  };
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const batchesRes = await query<BatchDbRow>(
    `SELECT
       b.id,
       b.creator_user_id,
       b.organization_id,
       o.name AS organization_name,
       b.matter_id,
       b.target_dropbox_id,
       b.mode,
       b.encrypted_batch_label,
       b.recipient_count,
       b.dispatched_count,
       b.status,
       b.created_at,
       b.revoked_at
     FROM dispatch_batches b
     LEFT JOIN organizations o ON o.id = b.organization_id
     LEFT JOIN organization_members om
       ON om.organization_id = b.organization_id
      AND om.user_id = $1
      AND om.status = 'active'
     WHERE (
         (b.organization_id IS NULL AND b.creator_user_id = $1)
         OR (b.organization_id IS NOT NULL AND om.user_id IS NOT NULL)
       )
       AND ($2::uuid IS NULL OR b.organization_id = $2)
     ORDER BY b.created_at DESC
     LIMIT 50`,
    [session.user.id, session.apiKeyOrganizationId],
  );

  if (batchesRes.rows.length === 0) {
    return jsonNoStore({ batches: [] });
  }

  const batchIds = batchesRes.rows.map((r) => r.id);
  const [txRes, boxRes] = await Promise.all([
    query<BatchTransferStatsRow>(
      `SELECT
         t.batch_id,
         t.status,
         t.download_count,
         t.expires_at,
         EXISTS (
           SELECT 1
           FROM transfer_attestations ta
           WHERE ta.transfer_id = t.id
         ) AS is_attested
       FROM transfers t
       WHERE t.batch_id = ANY($1::uuid[])`,
      [batchIds],
    ),
    query<BatchDropboxStatsRow>(
      `SELECT d.batch_id, d.submission_count
       FROM dropboxes d
       WHERE d.batch_id = ANY($1::uuid[])`,
      [batchIds],
    ),
  ]);

  const now = new Date();
  const countsMap = new Map<
    string,
    {
      totalTransfers: number;
      pending: number;
      active: number;
      viewed: number;
      attested: number;
      burned: number;
      expired: number;
      totalDropboxes: number;
      dropboxSubmissions: number;
    }
  >();
  for (const id of batchIds) {
    countsMap.set(id, emptyCounts());
  }

  for (const row of txRes.rows) {
    const acc = countsMap.get(row.batch_id);
    if (!acc) continue;
    acc.totalTransfers += 1;
    const live = computeLiveTransferStatus(
      {
        status: row.status,
        downloadCount: row.download_count,
        expiresAt: row.expires_at,
      },
      now,
    );
    acc[live] += 1;
    if (row.is_attested) {
      acc.attested += 1;
    }
  }

  for (const row of boxRes.rows) {
    const acc = countsMap.get(row.batch_id);
    if (!acc) continue;
    acc.totalDropboxes += 1;
    acc.dropboxSubmissions += row.submission_count;
  }

  const batches: BatchSummaryItem[] = batchesRes.rows.map((row) => ({
    id: row.id,
    creatorUserId: row.creator_user_id,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    matterId: row.matter_id,
    targetDropboxId: row.target_dropbox_id,
    mode: row.mode,
    encryptedBatchLabel:
      row.creator_user_id === session.user.id && row.encrypted_batch_label
        ? encodeBase64Url(new Uint8Array(row.encrypted_batch_label))
        : null,
    recipientCount: row.recipient_count,
    dispatchedCount: row.dispatched_count,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    counts: countsMap.get(row.id) ?? emptyCounts(),
  }));

  return jsonNoStore({ batches });
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const writesPaused = await enforceWorkspaceWritesOpen(request);
  if (writesPaused) {
    return writesPaused;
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
    RATE_LIMITS.batchCreate,
  );
  if (limited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/batches",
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

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createBatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid batch dispatch parameters.",
      },
      400,
    );
  }

  const {
    id: requestedId,
    mode,
    recipient_count,
    organization_id,
    matter_id = null,
    target_dropbox_id = null,
    encrypted_batch_label = null,
  } = parsed.data;

  const targetOrgId = resolveScopedTargetOrgId(session, organization_id);
  const scopeDenied = assertApiKeyOrgAccess(session, targetOrgId);
  if (scopeDenied) return scopeDenied;
  const mfaDenied = await assertOrgMemberMfa(session.user.id, targetOrgId);
  if (mfaDenied) return mfaDenied;
  let effectivePlanTier: PlanTier = session.user.planTier;
  let organizationName: string | null = null;

  if (targetOrgId) {
    const orgRes = await query<{
      name: string;
      owner_plan_tier: string;
      owner_plan_override_tier: string | null;
      owner_plan_override_expires_at: Date | null;
    }>(
      `SELECT
         o.name,
         owner_u.plan_tier AS owner_plan_tier,
         owner_u.plan_override_tier AS owner_plan_override_tier,
         owner_u.plan_override_expires_at AS owner_plan_override_expires_at
       FROM organizations o
       JOIN users owner_u ON owner_u.id = o.owner_id
       JOIN organization_members om ON om.organization_id = o.id
       WHERE o.id = $1
         AND om.user_id = $2
         AND om.status = 'active'
       LIMIT 1`,
      [targetOrgId, session.user.id],
    );
    const orgRow = orgRes.rows[0];
    if (!orgRow) {
      return jsonNoStore(
        { error: "Active organization membership is required for org batches." },
        403,
      );
    }
    organizationName = orgRow.name;
    effectivePlanTier = resolveEffectivePlanTier(
      orgRow.owner_plan_tier,
      orgRow.owner_plan_override_tier,
      orgRow.owner_plan_override_expires_at,
    );
  }

  let resolvedMatterId: string | null = null;
  if (matter_id) {
    const matterCheck = await validateMatterAttachment({
      matterId: matter_id,
      userId: session.user.id,
      targetOrgId,
    });
    if (!matterCheck.ok) {
      return jsonNoStore({ error: matterCheck.error }, matterCheck.status);
    }
    resolvedMatterId = matterCheck.matter.id;
  }

  if (target_dropbox_id) {
    const boxRes = await query<{
      id: string;
      owner_id: string;
      organization_id: string | null;
      status: string;
      expires_at: Date;
    }>(
      `SELECT id, owner_id, organization_id, status, expires_at
       FROM dropboxes
       WHERE id = $1
       LIMIT 1`,
      [target_dropbox_id],
    );
    const box = boxRes.rows[0];
    if (!box || box.status !== "active" || box.expires_at.getTime() <= Date.now()) {
      return jsonNoStore(
        { error: "Target dropbox is not active or does not exist." },
        404,
      );
    }
    if ((box.organization_id ?? null) !== (targetOrgId ?? null)) {
      return jsonNoStore(
        { error: "Target dropbox organization scope does not match batch scope." },
        400,
      );
    }
    if (!box.organization_id && box.owner_id !== session.user.id) {
      return jsonNoStore({ error: "Access denied for target dropbox." }, 403);
    }
  }

  const batchId = requestedId ?? randomUUID();
  const labelBuffer = encrypted_batch_label
    ? Buffer.from(decodeBase64Url(encrypted_batch_label))
    : null;

  const created = await withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('gateward:user-quota:' || $1, 0))`,
      [session.user.id],
    );
    const activeRes = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM transfers
       WHERE sender_id = $1
         AND status IN ('pending', 'active')
         AND expires_at > NOW()`,
      [session.user.id],
    );
    const violation = checkBatchCreateEntitlement(effectivePlanTier, {
      recipientCount: recipient_count,
      currentActiveTransfers: activeRes.rows[0]?.count ?? 0,
      mode,
    });
    if (violation) {
      void emitSentinelSignal({
        signalType: "quota.exceeded",
        severity: "low",
        routeKey: "POST /api/batches",
        statusCode: 403,
        ruleKey: "quota.storage_burst",
        ipHash,
        orgId: targetOrgId,
        actor: actorCtx,
        targetType: "user",
        targetId: session.user.id,
        metadata: {
          mode,
          recipient_count,
        },
      }).catch(() => undefined);
      return { kind: "quota" as const, response: planUpgradeRequiredResponse(violation) };
    }

    const ins = await client.query<{
      id: string;
      created_at: Date;
    }>(
      `INSERT INTO dispatch_batches (
         id,
         creator_user_id,
         organization_id,
         matter_id,
         target_dropbox_id,
         mode,
         encrypted_batch_label,
         recipient_count
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, created_at`,
      [
        batchId,
        session.user.id,
        targetOrgId,
        resolvedMatterId,
        target_dropbox_id,
        mode,
        labelBuffer,
        recipient_count,
      ],
    );
    const row = ins.rows[0]!;

    await insertGovernanceAuditEvent(client, {
      scopeType: targetOrgId ? "org" : "user",
      scopeId: targetOrgId ?? session.user.id,
      actorUserId: session.user.id,
      eventType: "batch.created",
      targetId: row.id,
      metadata: {
        mode,
        recipient_count,
        matter_id: resolvedMatterId,
      },
      ipHash,
    });

    await enqueueWebhookEvent(client, {
      userId: targetOrgId ? null : session.user.id,
      organizationId: targetOrgId,
      eventType: "batch.created",
      data: {
        batch_id: row.id,
        mode,
        recipient_count,
        organization_id: targetOrgId,
        matter_id: resolvedMatterId,
      },
    });

    return { kind: "created" as const, row };
  });

  if (created.kind === "quota") {
    return created.response;
  }

  const item: BatchSummaryItem = {
    id: created.row.id,
    creatorUserId: session.user.id,
    organizationId: targetOrgId,
    organizationName,
    matterId: resolvedMatterId,
    targetDropboxId: target_dropbox_id,
    mode,
    encryptedBatchLabel: encrypted_batch_label,
    recipientCount: recipient_count,
    dispatchedCount: 0,
    status: "active",
    createdAt: created.row.created_at.toISOString(),
    revokedAt: null,
    counts: emptyCounts(),
  };

  void emitSentinelSignal({
    signalType: "transfer.created",
    severity: "info",
    routeKey: "POST /api/batches",
    statusCode: 201,
    ruleKey: "transfer.velocity_spike",
    ipHash,
    orgId: targetOrgId,
    actor: actorCtx,
    targetType: "user",
    targetId: session.user.id,
    weightPoints: Math.max(1, Math.min(25, recipient_count)),
    planTier: effectivePlanTier,
    metadata: {
      mode,
      recipient_count,
    },
  }).catch(() => undefined);

  return jsonNoStore({ batch: item }, 201);
}
