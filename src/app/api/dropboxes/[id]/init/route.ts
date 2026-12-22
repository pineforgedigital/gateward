import { encodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import {
  type ChecklistSlotStatus,
  dropboxInitSchema,
  UNIFORM_DROPBOX_UNAVAILABLE_BODY,
} from "@/lib/dropboxes/validation";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { checkGlobalManagedStorageQuota } from "@/lib/storage/global-quota";
import { createPresignedPutUrls, getEnabledByosOrgId } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { MAX_TTL_SECONDS, transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface ActiveDropboxRow {
  id: string;
  owner_id: string;
  matter_id: string | null;
  organization_id: string | null;
  org_owner_id: string | null;
  quorum_threshold: number | null;
  owner_key_version: number;
  max_size_bytes: string;
  max_submissions: number;
  submission_count: number;
  status: string;
  expires_at: Date;
}

class DropboxInitRejectionError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.error ?? "Dropbox upload initialization rejected."));
  }
}

interface TeamRecipientRow {
  user_id: string;
  public_key: Buffer;
  key_version: number;
}

interface InitTransferRow {
  id: string;
  expires_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { effective: settings, operator } =
    await getEffectiveSystemSettingsForRequest(request);

  const clientIpHash = hashClientIp(request);
  if (!operator.isVerifiedOperator && (await isIpHashBlocked(clientIpHash))) {
    return jsonNoStore(
      {
        error: "Access from this network has been restricted.",
        code: "IP_BLOCKED",
      },
      403,
    );
  }

  if (!operator.isVerifiedOperator) {
    const containmentHit = await checkActiveSentinelContainment({
      targetType: "ip_hash",
      targetId: clientIpHash,
      actions: ["upload_cooldown", "guest_access_throttle"],
    });
    if (containmentHit) {
      return sentinelContainmentResponse(containmentHit);
    }
  }

  if (settings.guestUploadsPaused) {
    return jsonNoStore(
      {
        error:
          "Guest uploads are temporarily paused. Please try again later.",
        code: "GUEST_UPLOADS_PAUSED",
      },
      503,
    );
  }

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.dropboxInit);
  if (limited) return limited;

  const powBlocked = await enforcePow(request, "dropbox_init");
  if (powBlocked) return powBlocked;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  if (!operator.isVerifiedOperator) {
    const resourceHit = await checkActiveSentinelContainment({
      targetType: "resource",
      targetId: id,
      actions: ["upload_cooldown", "guest_access_throttle"],
    });
    if (resourceHit) {
      return sentinelContainmentResponse(resourceHit);
    }
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = dropboxInitSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid inbound upload initialization parameters.",
      },
      400,
    );
  }

  const {
    chunk_count,
    total_size_bytes,
    ttl_seconds,
    checklist_slot_id = null,
  } = parsed.data;
  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);

  let initOutcome: {
    created: InitTransferRow;
    dropbox: ActiveDropboxRow;
    teamRecipients:
      | { user_id: string; public_key: string; key_version: number }[]
      | null;
    storageOrgId: string | null;
  };
  try {
    initOutcome = await withTransaction(async (client) => {
      const dropboxRes = await client.query<ActiveDropboxRow>(
        `SELECT
           d.id,
           d.owner_id,
           d.matter_id,
           d.organization_id,
           o.owner_id AS org_owner_id,
           d.quorum_threshold,
           COALESCE(
             (
               SELECT uk.version
               FROM user_keys uk
               WHERE uk.user_id = d.owner_id AND uk.status = 'active'
               LIMIT 1
             ),
             1
           )::int AS owner_key_version,
           d.max_size_bytes,
           d.max_submissions,
           d.submission_count,
           d.status,
           d.expires_at
         FROM dropboxes d
         LEFT JOIN organizations o ON o.id = d.organization_id
         WHERE d.id = $1
         FOR UPDATE OF d`,
        [id],
      );

      const dropbox = dropboxRes.rows[0];
      if (
        !dropbox ||
        (customOrgId && dropbox.organization_id !== customOrgId) ||
        dropbox.expires_at.getTime() <= Date.now()
      ) {
        throw new DropboxInitRejectionError(410, UNIFORM_DROPBOX_UNAVAILABLE_BODY);
      }
      if (dropbox.status === "paused") {
        throw new DropboxInitRejectionError(423, {
          error: "This File Request is temporarily paused by the sender.",
          code: "DROPBOX_PAUSED",
        });
      }
      if (dropbox.status !== "active") {
        throw new DropboxInitRejectionError(410, UNIFORM_DROPBOX_UNAVAILABLE_BODY);
      }

      if (total_size_bytes > Number(dropbox.max_size_bytes)) {
        throw new DropboxInitRejectionError(413, {
          error: "File exceeds this dropbox's maximum size limit.",
        });
      }

      let resolvedSlotId: string | null = null;
      let isReplacementSlot = false;
      if (checklist_slot_id) {
        const slotRes = await client.query<{
          id: string;
          status: ChecklistSlotStatus;
        }>(
          `SELECT id, status
           FROM dropbox_checklist_slots
           WHERE id = $1
             AND dropbox_id = $2
           FOR UPDATE`,
          [checklist_slot_id, dropbox.id],
        );
        const slot = slotRes.rows[0];
        if (!slot) {
          throw new DropboxInitRejectionError(400, {
            error: "Checklist slot does not belong to this dropbox.",
          });
        }
        if (slot.status === "approved") {
          throw new DropboxInitRejectionError(409, {
            error: "This document slot has already been approved.",
            code: "SLOT_ALREADY_APPROVED",
          });
        }
        isReplacementSlot = slot.status === "replacement_requested";
        resolvedSlotId = slot.id;
      }

      const pendingCountRes = await client.query<{ pending_count: number }>(
        `SELECT COUNT(*)::int AS pending_count
         FROM transfers
         WHERE dropbox_id = $1
           AND status = 'pending'
           AND expires_at > NOW()
           AND created_at > NOW() - INTERVAL '15 minutes'`,
        [dropbox.id],
      );
      const pendingCount = pendingCountRes.rows[0]?.pending_count ?? 0;
      if (
        dropbox.submission_count + pendingCount >= dropbox.max_submissions &&
        !isReplacementSlot
      ) {
        throw new DropboxInitRejectionError(410, UNIFORM_DROPBOX_UNAVAILABLE_BODY);
      }

      let teamRecipients:
        | { user_id: string; public_key: string; key_version: number }[]
        | null = null;
      if (dropbox.organization_id) {
        const recRes = await client.query<TeamRecipientRow>(
          `SELECT
             om.user_id,
             u.public_key,
             COALESCE(
               (
                 SELECT uk.version
                 FROM user_keys uk
                 WHERE uk.user_id = u.id AND uk.status = 'active'
                 LIMIT 1
               ),
               1
             )::int AS key_version
           FROM organization_members om
           JOIN users u ON u.id = om.user_id
           WHERE om.organization_id = $1
             AND om.status = 'active'
           ORDER BY om.created_at ASC`,
          [dropbox.organization_id],
        );
        if (
          recRes.rows.length === 0 ||
          (dropbox.quorum_threshold !== null &&
            recRes.rows.length < dropbox.quorum_threshold)
        ) {
          throw new DropboxInitRejectionError(
            410,
            UNIFORM_DROPBOX_UNAVAILABLE_BODY,
          );
        }
        teamRecipients = recRes.rows.map((r) => ({
          user_id: r.user_id,
          public_key: encodeBase64Url(new Uint8Array(r.public_key)),
          key_version: r.key_version,
        }));
      }

      // Anchor team dropbox audit events to org owner's chain so every active user's chain remains valid.
      const anchorRecipientId = dropbox.org_owner_id ?? dropbox.owner_id;
      const storageOrgId = await getEnabledByosOrgId(
        dropbox.organization_id,
        client,
      );
      const globalStorageCheck = await checkGlobalManagedStorageQuota({
        additionalBytes: total_size_bytes,
        storageOrgId,
        routeKey: "POST /api/dropboxes/[id]/init",
        client,
      });
      if (!globalStorageCheck.allowed) {
        throw new DropboxInitRejectionError(503, {
          error: globalStorageCheck.errorMessage,
          code: "GLOBAL_STORAGE_CAP_REACHED",
        });
      }

      let effectiveTtlSeconds = Math.min(ttl_seconds, MAX_TTL_SECONDS);
      if (dropbox.organization_id) {
        const policyRes = await client.query<{ max_ttl_seconds: number | null }>(
          `SELECT max_ttl_seconds
           FROM org_policies
           WHERE organization_id = $1
           LIMIT 1`,
          [dropbox.organization_id],
        );
        const policyMaxTtl = policyRes.rows[0]?.max_ttl_seconds ?? null;
        if (policyMaxTtl !== null && policyMaxTtl > 0) {
          effectiveTtlSeconds = Math.min(effectiveTtlSeconds, policyMaxTtl);
        }
      }

      const insertRes = await client.query<InitTransferRow>(
        `INSERT INTO transfers (
           sender_id,
           recipient_id,
           dropbox_id,
           checklist_slot_id,
           matter_id,
           organization_id,
           storage_org_id,
           direction,
           encrypted_metadata,
           chunk_count,
           total_size_bytes,
           burn_after_view,
           status,
           expires_at
         )
         VALUES (
           NULL,
           $1,
           $2,
           $3,
           $4,
           $5,
           $6,
           'inbound_dropbox',
           $7,
           $8,
           $9,
           FALSE,
           'pending',
           NOW() + make_interval(secs => $10)
         )
         RETURNING id, expires_at`,
        [
          anchorRecipientId,
          dropbox.id,
          resolvedSlotId,
          dropbox.matter_id,
          dropbox.organization_id,
          storageOrgId,
          Buffer.alloc(0),
          chunk_count,
          total_size_bytes,
          effectiveTtlSeconds,
        ],
      );
      const created = insertRes.rows[0];
      if (!created) {
        throw new DropboxInitRejectionError(500, {
          error: "Failed to initialize inbound upload.",
        });
      }

      return { created, dropbox, teamRecipients, storageOrgId };
    });
  } catch (err) {
    if (err instanceof DropboxInitRejectionError) {
      if (err.status === 413) {
        void emitSentinelSignal({
          signalType: "quota.exceeded",
          severity: "low",
          routeKey: "POST /api/dropboxes/[id]/init",
          statusCode: 413,
          ruleKey: "quota.storage_burst",
          ipHash: clientIpHash,
          targetType: "ip_hash",
          targetId: clientIpHash,
          metadata: { quota_code: "dropbox_size_limit" },
        }).catch(() => undefined);
      }
      const res = jsonNoStore(err.body, err.status);
      if (err.status === 503) {
        res.headers.set("Retry-After", "300");
      }
      return res;
    }
    throw err;
  }

  const { created, dropbox, teamRecipients, storageOrgId } = initOutcome;

  const uploadUrls = await createPresignedPutUrls(
    created.id,
    chunk_count,
    total_size_bytes,
    storageOrgId,
  );

  return jsonNoStore(
    {
      transfer_uuid: created.id,
      expires_at: created.expires_at.toISOString(),
      upload_urls: uploadUrls,
      quorum_threshold: dropbox.quorum_threshold,
      owner_key_version: dropbox.organization_id
        ? null
        : dropbox.owner_key_version,
      ...(teamRecipients ? { recipients: teamRecipients } : {}),
    },
    201,
  );
}
