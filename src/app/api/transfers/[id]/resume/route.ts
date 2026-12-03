import {
  assertTransferApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  createPresignedPutUrlsForIndices,
  listTransferChunks,
  type StoredChunkInfo,
} from "@/lib/storage/s3";
import {
  expectedChunkCiphertextBytes,
  persistVerifiedChunks,
} from "@/lib/storage/verify-chunks";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface PendingTransferRow {
  id: string;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  resolved_org_id: string | null;
  chunk_count: number;
  total_size_bytes: string;
  storage_org_id: string | null;
  expires_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.transferResume,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  const pendingRes = await query<PendingTransferRow>(
    `SELECT
       t.id,
       t.direction,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id) AS resolved_org_id,
       t.chunk_count,
       t.total_size_bytes,
       t.storage_org_id,
       t.expires_at
     FROM transfers t
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     LEFT JOIN dispatch_batches b ON b.id = t.batch_id
     WHERE t.id = $1
       AND t.sender_id = $2
       AND t.status = 'pending'
       AND t.expires_at > NOW()
     LIMIT 1`,
    [id, session.user.id],
  );

  const pending = pendingRes.rows[0];
  if (!pending) {
    return unavailableResponse();
  }
  const scopeDenied = assertTransferApiKeyOrgAccess(session, {
    direction: pending.direction,
    resolvedOrgId: pending.resolved_org_id,
  });
  if (scopeDenied) return scopeDenied;

  const totalSizeBytes = Number(pending.total_size_bytes);
  const storedChunks = await listTransferChunks(
    pending.id,
    pending.storage_org_id,
  );
  const storedByIndex = new Map<number, StoredChunkInfo>();
  for (const item of storedChunks) {
    storedByIndex.set(item.chunkIndex, item);
  }

  const uploadedChunks: number[] = [];
  const verifiedChunks: StoredChunkInfo[] = [];
  const missingChunks: number[] = [];

  for (let i = 0; i < pending.chunk_count; i++) {
    const found = storedByIndex.get(i);
    const expectedBytes = expectedChunkCiphertextBytes(
      totalSizeBytes,
      pending.chunk_count,
      i,
    );
    if (found && found.sizeBytes === expectedBytes) {
      uploadedChunks.push(i);
      verifiedChunks.push(found);
    } else {
      missingChunks.push(i);
    }
  }

  if (verifiedChunks.length > 0) {
    await withTransaction(async (client) => {
      await persistVerifiedChunks(client, pending.id, verifiedChunks);
    });
  }

  const uploadUrls =
    missingChunks.length > 0
      ? await createPresignedPutUrlsForIndices(
          pending.id,
          missingChunks,
          pending.chunk_count,
          totalSizeBytes,
          pending.storage_org_id,
        )
      : {};

  return jsonNoStore({
    transfer_uuid: pending.id,
    chunk_count: pending.chunk_count,
    uploaded_chunks: uploadedChunks,
    missing_chunks: missingChunks,
    upload_urls: uploadUrls,
    expires_at: pending.expires_at.toISOString(),
  });
}
