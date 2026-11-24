import { encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import {
  dropboxInitSchema,
  UNIFORM_DROPBOX_UNAVAILABLE_BODY,
} from "@/lib/dropboxes/validation";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { createPresignedPutUrls } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface ActiveDropboxRow {
  id: string;
  owner_id: string;
  organization_id: string | null;
  org_owner_id: string | null;
  max_size_bytes: string;
}

interface TeamRecipientRow {
  user_id: string;
  public_key: Buffer;
}

interface InitTransferRow {
  id: string;
  expires_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.dropboxInit);
  if (limited) return limited;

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
       d.organization_id,
       o.owner_id AS org_owner_id,
       d.max_size_bytes
     FROM dropboxes d
     LEFT JOIN organizations o ON o.id = d.organization_id
     WHERE d.id = $1
       AND d.status = 'active'
       AND d.expires_at > NOW()
       AND d.submission_count < d.max_submissions
     LIMIT 1`,
    [id],
  );

  const dropbox = dropboxRes.rows[0];
  if (!dropbox) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  const { chunk_count, total_size_bytes, ttl_seconds } = parsed.data;
  if (total_size_bytes > Number(dropbox.max_size_bytes)) {
    return jsonNoStore(
      { error: "File exceeds this dropbox's maximum size limit." },
      413,
    );
  }

  let teamRecipients: { user_id: string; public_key: string }[] | null = null;
  if (dropbox.organization_id) {
    const recRes = await query<TeamRecipientRow>(
      `SELECT om.user_id, u.public_key
       FROM organization_members om
       JOIN users u ON u.id = om.user_id
       WHERE om.organization_id = $1
         AND om.status = 'active'
       ORDER BY om.created_at ASC`,
      [dropbox.organization_id],
    );
    if (recRes.rows.length === 0) {
      return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
    }
    teamRecipients = recRes.rows.map((r) => ({
      user_id: r.user_id,
      public_key: encodeBase64Url(new Uint8Array(r.public_key)),
    }));
  }

  // Anchor team dropbox audit events to org owner's chain so every active user's chain remains valid.
  const anchorRecipientId = dropbox.org_owner_id ?? dropbox.owner_id;

  const created = await withTransaction(async (client) => {
    const insertRes = await client.query<InitTransferRow>(
      `INSERT INTO transfers (
         sender_id,
         recipient_id,
         dropbox_id,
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
         'inbound_dropbox',
         $3,
         $4,
         $5,
         FALSE,
         'pending',
         NOW() + make_interval(secs => $6)
       )
       RETURNING id, expires_at`,
      [
        anchorRecipientId,
        dropbox.id,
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

  const uploadUrls = await createPresignedPutUrls(created.id, chunk_count);

  return jsonNoStore(
    {
      transfer_uuid: created.id,
      expires_at: created.expires_at.toISOString(),
      upload_urls: uploadUrls,
      ...(teamRecipients ? { recipients: teamRecipients } : {}),
    },
    201,
  );
}
