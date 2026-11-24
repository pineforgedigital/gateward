import { resolveAuthContext } from "@/lib/auth/context";
import { encodeBase64Url } from "@/lib/crypto";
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
  sender_id: string | null;
  recipient_id: string | null;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  delivery_mode: "magic_link" | "split_key_email";
  email_sent_at: Date | null;
  encrypted_sender_label: Buffer | null;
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
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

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
       sender_id,
       recipient_id,
       direction,
       delivery_mode,
       email_sent_at,
       encrypted_sender_label,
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

      const isLabelOwner =
        row.sender_id === session.user.id ||
        (row.sender_id === null && row.recipient_id === session.user.id);

      return {
        id: row.id,
        direction: row.direction,
        delivery_mode: row.delivery_mode,
        email_sent_at: row.email_sent_at
          ? row.email_sent_at.toISOString()
          : null,
        encrypted_sender_label:
          isLabelOwner && row.encrypted_sender_label
            ? encodeBase64Url(new Uint8Array(row.encrypted_sender_label))
            : null,
        can_edit_label: isLabelOwner,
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
