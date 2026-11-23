import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  computeLiveDropboxStatus,
  type DropboxSummaryItem,
  type InboundTransferSummaryItem,
} from "@/lib/dropboxes/validation";
import { computeLiveTransferStatus } from "@/lib/transfers/status";

interface DropboxRow {
  id: string;
  title: string;
  max_size_bytes: string;
  max_submissions: number;
  submission_count: number;
  status: string;
  expires_at: Date;
  created_at: Date;
}

interface InboundTransferRow {
  id: string;
  dropbox_id: string | null;
  dropbox_title: string | null;
  chunk_count: number;
  total_size_bytes: string;
  download_count: number;
  status: string;
  expires_at: Date;
  storage_purged_at: Date | null;
  created_at: Date;
}

interface OwnerKeysRow {
  kdf_salt: Buffer | null;
  encrypted_private_key: Buffer;
}

export interface OwnerDropboxesWorkspace {
  dropboxes: DropboxSummaryItem[];
  inboundTransfers: InboundTransferSummaryItem[];
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  nowMs: number;
}

/**
 * Loads an authenticated owner's dropboxes, inbound submissions, and wrapped identity key metadata.
 */
export async function loadOwnerDropboxesWorkspace(
  userId: string,
): Promise<OwnerDropboxesWorkspace> {
  const [dropboxesRes, inboundRes, userKeysRes] = await Promise.all([
    query<DropboxRow>(
      `SELECT
         id,
         title,
         max_size_bytes,
         max_submissions,
         submission_count,
         status,
         expires_at,
         created_at
       FROM dropboxes
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [userId],
    ),
    query<InboundTransferRow>(
      `SELECT
         t.id,
         t.dropbox_id,
         d.title AS dropbox_title,
         t.chunk_count,
         t.total_size_bytes,
         t.download_count,
         t.status,
         t.expires_at,
         t.storage_purged_at,
         t.created_at
       FROM transfers t
       LEFT JOIN dropboxes d ON d.id = t.dropbox_id
       WHERE t.recipient_id = $1
         AND t.direction = 'inbound_dropbox'
       ORDER BY t.created_at DESC
       LIMIT 100`,
      [userId],
    ),
    query<OwnerKeysRow>(
      `SELECT kdf_salt, encrypted_private_key
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    ),
  ]);

  const now = new Date();

  const dropboxes: DropboxSummaryItem[] = dropboxesRes.rows.map((row) => ({
    id: row.id,
    title: row.title,
    maxSizeBytes: Number(row.max_size_bytes),
    maxSubmissions: row.max_submissions,
    submissionCount: row.submission_count,
    status: row.status,
    liveStatus: computeLiveDropboxStatus(
      { status: row.status, expiresAt: row.expires_at },
      now,
    ),
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  }));

  const inboundTransfers: InboundTransferSummaryItem[] = inboundRes.rows.map(
    (row) => ({
      id: row.id,
      dropboxId: row.dropbox_id,
      dropboxTitle: row.dropbox_title,
      chunkCount: row.chunk_count,
      totalSizeBytes: Number(row.total_size_bytes),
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
    }),
  );

  const keysRow = userKeysRes.rows[0];
  const accountKeys = keysRow
    ? {
        kdfSalt: keysRow.kdf_salt
          ? encodeBase64Url(new Uint8Array(keysRow.kdf_salt))
          : null,
        encryptedPrivateKey: encodeBase64Url(
          new Uint8Array(keysRow.encrypted_private_key),
        ),
      }
    : null;

  return {
    dropboxes,
    inboundTransfers,
    accountKeys,
    nowMs: now.getTime(),
  };
}
