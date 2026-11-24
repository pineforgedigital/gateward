import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  computeLiveTransferStatus,
  matchesStatusFilter,
  transferListQuerySchema,
} from "@/lib/transfers/status";

export const dynamic = "force-dynamic";

interface TransferListRow {
  id: string;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  delivery_mode: "magic_link" | "split_key_email";
  email_sent_at: Date | null;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  download_count: number;
  status: string;
  expires_at: Date;
  storage_purged_at: Date | null;
  created_at: Date;
}

export async function GET(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const url = new URL(request.url);
  const parsedQuery = transferListQuerySchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });

  if (!parsedQuery.success) {
    return jsonNoStore({ error: "Invalid transfer list query parameters." }, 400);
  }

  const { status: filterStatus, limit } = parsedQuery.data;

  const result = await query<TransferListRow>(
    `SELECT
       id,
       direction,
       delivery_mode,
       email_sent_at,
       chunk_count,
       total_size_bytes,
       burn_after_view,
       download_count,
       status,
       expires_at,
       storage_purged_at,
       created_at
     FROM transfers
     WHERE sender_id = $1
        OR recipient_id = $1
     ORDER BY created_at DESC
     LIMIT 200`,
    [session.user.id],
  );

  const now = new Date();
  const transfers = result.rows
    .map((row) => {
      const liveStatus = computeLiveTransferStatus(
        {
          status: row.status,
          downloadCount: row.download_count,
          expiresAt: row.expires_at,
        },
        now,
      );

      return {
        id: row.id,
        direction: row.direction,
        delivery_mode: row.delivery_mode,
        email_sent_at: row.email_sent_at
          ? row.email_sent_at.toISOString()
          : null,
        chunk_count: row.chunk_count,
        total_size_bytes: Number(row.total_size_bytes),
        burn_after_view: row.burn_after_view,
        download_count: row.download_count,
        status: row.status,
        live_status: liveStatus,
        expires_at: row.expires_at.toISOString(),
        storage_purged_at: row.storage_purged_at
          ? row.storage_purged_at.toISOString()
          : null,
        created_at: row.created_at.toISOString(),
      };
    })
    .filter((item) => matchesStatusFilter(item.live_status, filterStatus))
    .slice(0, limit);

  return jsonNoStore({ transfers });
}
