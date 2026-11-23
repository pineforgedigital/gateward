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
  max_size_bytes: string;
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
    `SELECT id, owner_id, max_size_bytes
     FROM dropboxes
     WHERE id = $1
       AND status = 'active'
       AND expires_at > NOW()
       AND submission_count < max_submissions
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
        dropbox.owner_id,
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
    },
    201,
  );
}
