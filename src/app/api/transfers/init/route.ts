import { withTransaction } from "@/lib/db";
import { createPresignedPutUrls } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { initTransferSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface InitRow {
  id: string;
  expires_at: Date;
}

export async function POST(request: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = initTransferSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: "Invalid transfer initialization parameters.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const { chunk_count, total_size_bytes, ttl_seconds, burn_after_view } =
    parsed.data;

  const created = await withTransaction(async (client) => {
    const result = await client.query<InitRow>(
      `INSERT INTO transfers (
         sender_id,
         direction,
         encrypted_metadata,
         chunk_count,
         total_size_bytes,
         burn_after_view,
         max_downloads,
         status,
         expires_at
       )
       VALUES (
         NULL,
         'outbound_link',
         $1,
         $2,
         $3,
         $4,
         $5,
         'pending',
         NOW() + make_interval(secs => $6)
       )
       RETURNING id, expires_at`,
      [
        Buffer.alloc(0),
        chunk_count,
        total_size_bytes,
        burn_after_view,
        burn_after_view ? 1 : null,
        ttl_seconds,
      ],
    );
    return result.rows[0];
  });

  if (!created) {
    return jsonNoStore({ error: "Failed to initialize transfer." }, 500);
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
