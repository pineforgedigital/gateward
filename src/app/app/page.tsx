import { TransfersDashboard } from "@/components/dashboard/TransfersDashboard";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  computeLiveTransferStatus,
  type DashboardTransferItem,
} from "@/lib/transfers/status";

export const dynamic = "force-dynamic";

interface TransferRow {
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

export default async function DashboardPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const result = await query<TransferRow>(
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
     LIMIT 100`,
    [session.user.id],
  );

  const now = new Date();
  const items: DashboardTransferItem[] = result.rows.map((row) => {
    const isLabelOwner =
      row.sender_id === session.user.id ||
      (row.sender_id === null && row.recipient_id === session.user.id);

    return {
      id: row.id,
      direction: row.direction,
      deliveryMode: row.delivery_mode,
      emailSentAt: row.email_sent_at ? row.email_sent_at.toISOString() : null,
      encryptedSenderLabel:
        isLabelOwner && row.encrypted_sender_label
          ? encodeBase64Url(new Uint8Array(row.encrypted_sender_label))
          : null,
      canEditLabel: isLabelOwner,
      chunkCount: row.chunk_count,
      totalSizeBytes: Number(row.total_size_bytes),
      burnAfterView: row.burn_after_view,
      downloadCount: row.download_count,
      status: row.status,
      liveStatus: computeLiveTransferStatus(
        {
          status: row.status,
          downloadCount: row.download_count,
          expiresAt: row.expires_at,
        },
        now,
      ),
      expiresAt: row.expires_at.toISOString(),
      storagePurgedAt: row.storage_purged_at
        ? row.storage_purged_at.toISOString()
        : null,
      createdAt: row.created_at.toISOString(),
    };
  });

  return (
    <TransfersDashboard
      initialTransfers={items}
      initialNowMs={now.getTime()}
    />
  );
}
