import { encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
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
import { createPresignedPutUrls, getEnabledByosOrgId } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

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

  if (!operator.isVerifiedOperator && (await isIpHashBlocked(hashClientIp(request)))) {
    return jsonNoStore(
      {
        error: "Access from this network has been restricted.",
        code: "IP_BLOCKED",
      },
      403,
    );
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

  const dropboxRes = await query<ActiveDropboxRow>(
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
       d.submission_count
     FROM dropboxes d
     LEFT JOIN organizations o ON o.id = d.organization_id
     WHERE d.id = $1
       AND d.status = 'active'
       AND d.expires_at > NOW()
       AND (
         d.submission_count < d.max_submissions
         OR EXISTS (
           SELECT 1
           FROM dropbox_checklist_slots s
           WHERE s.dropbox_id = d.id
             AND s.status = 'replacement_requested'
         )
       )
     LIMIT 1`,
    [id],
  );

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  const dropbox = dropboxRes.rows[0];
  if (!dropbox || (customOrgId && dropbox.organization_id !== customOrgId)) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  const {
    chunk_count,
    total_size_bytes,
    ttl_seconds,
    checklist_slot_id = null,
  } = parsed.data;
  if (total_size_bytes > Number(dropbox.max_size_bytes)) {
    return jsonNoStore(
      { error: "File exceeds this dropbox's maximum size limit." },
      413,
    );
  }

  let resolvedSlotId: string | null = null;
  if (checklist_slot_id) {
    const slotRes = await query<{
      id: string;
      status: ChecklistSlotStatus;
    }>(
      `SELECT id, status
       FROM dropbox_checklist_slots
       WHERE id = $1
         AND dropbox_id = $2
       LIMIT 1`,
      [checklist_slot_id, dropbox.id],
    );
    const slot = slotRes.rows[0];
    if (!slot) {
      return jsonNoStore(
        { error: "Checklist slot does not belong to this dropbox." },
        400,
      );
    }
    if (slot.status === "approved") {
      return jsonNoStore(
        {
          error: "This document slot has already been approved.",
          code: "SLOT_ALREADY_APPROVED",
        },
        409,
      );
    }
    if (
      dropbox.submission_count >= dropbox.max_submissions &&
      slot.status !== "replacement_requested"
    ) {
      return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
    }
    resolvedSlotId = slot.id;
  } else if (dropbox.submission_count >= dropbox.max_submissions) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  let teamRecipients:
    | { user_id: string; public_key: string; key_version: number }[]
    | null = null;
  if (dropbox.organization_id) {
    const recRes = await query<TeamRecipientRow>(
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
      return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
    }
    teamRecipients = recRes.rows.map((r) => ({
      user_id: r.user_id,
      public_key: encodeBase64Url(new Uint8Array(r.public_key)),
      key_version: r.key_version,
    }));
  }

  // Anchor team dropbox audit events to org owner's chain so every active user's chain remains valid.
  const anchorRecipientId = dropbox.org_owner_id ?? dropbox.owner_id;
  const storageOrgId = await getEnabledByosOrgId(dropbox.organization_id);

  const created = await withTransaction(async (client) => {
    const insertRes = await client.query<InitTransferRow>(
      `INSERT INTO transfers (
         sender_id,
         recipient_id,
         dropbox_id,
         checklist_slot_id,
         matter_id,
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
         'inbound_dropbox',
         $6,
         $7,
         $8,
         FALSE,
         'pending',
         NOW() + make_interval(secs => $9)
       )
       RETURNING id, expires_at`,
      [
        anchorRecipientId,
        dropbox.id,
        resolvedSlotId,
        dropbox.matter_id,
        storageOrgId,
        Buffer.alloc(0),
        chunk_count,
        total_size_bytes,
        ttl_seconds,
      ],
    );
    return insertRes.rows[0];
  });

  if (!created) {
    return jsonNoStore({ error: "Failed to initialize inbound upload." }, 500);
  }

  const uploadUrls = await createPresignedPutUrls(
    created.id,
    chunk_count,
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
