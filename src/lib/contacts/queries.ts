import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import { computePublicKeyFingerprint, encodeBase64Url } from "@/lib/crypto";
import { getPool, query } from "@/lib/db";
import {
  type AcceptedContactItem,
  type ContactsWorkspaceData,
  formatKeyFingerprint,
  type IncomingContactDropItem,
  type PendingContactRequestItem,
} from "@/lib/contacts/validation";
import { computeLiveTransferStatus } from "@/lib/transfers/status";

interface SqlQueryable {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<T>>;
}

interface SelfUserRow {
  email: string;
  public_key: Buffer;
  kdf_salt: Buffer | null;
  encrypted_private_key: Buffer;
}

interface AcceptedContactRow {
  id: string;
  contact_user_id: string;
  fingerprint_verified: boolean;
  created_at: Date;
  email: string;
  public_key: Buffer;
  key_version: number;
}

interface PendingContactRow {
  id: string;
  peer_user_id: string;
  created_at: Date;
  email: string;
  public_key: Buffer;
}

interface IncomingDropRow {
  id: string;
  sender_id: string | null;
  sender_email: string | null;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  download_count: number;
  status: string;
  expires_at: Date;
  storage_purged_at: Date | null;
  created_at: Date;
}

/**
 * Verifies that both accounts hold an active mutual `accepted` contact pairing.
 */
export async function hasAcceptedContactPair(
  userAId: string,
  userBId: string,
  client?: PoolClient,
): Promise<boolean> {
  if (userAId === userBId) {
    return false;
  }

  const runner: SqlQueryable = client ?? getPool();
  const res = await runner.query<{ pair_count: number }>(
    `SELECT COUNT(*)::int AS pair_count
     FROM contacts
     WHERE status = 'accepted'
       AND (
         (user_id = $1 AND contact_user_id = $2)
         OR (user_id = $2 AND contact_user_id = $1)
       )`,
    [userAId, userBId],
  );

  return (res.rows[0]?.pair_count ?? 0) === 2;
}

/**
 * Loads an authenticated user's contacts directory, pending requests,
 * incoming `contact_drop` transfers, and wrapped identity key metadata.
 */
export async function loadUserContactsWorkspace(
  userId: string,
): Promise<ContactsWorkspaceData> {
  const [selfRes, acceptedRes, incomingRes, outgoingRes, dropsRes] =
    await Promise.all([
      query<SelfUserRow>(
        `SELECT email, public_key, kdf_salt, encrypted_private_key
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [userId],
      ),
      query<AcceptedContactRow>(
        `SELECT
           c.id,
           c.contact_user_id,
           c.fingerprint_verified,
           c.created_at,
           u.email,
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
         FROM contacts c
         JOIN users u ON u.id = c.contact_user_id
         WHERE c.user_id = $1
           AND c.status = 'accepted'
         ORDER BY u.email ASC`,
        [userId],
      ),
      query<PendingContactRow>(
        `SELECT
           c.id,
           c.user_id AS peer_user_id,
           c.created_at,
           u.email,
           u.public_key
         FROM contacts c
         JOIN users u ON u.id = c.user_id
         WHERE c.contact_user_id = $1
           AND c.status = 'pending'
         ORDER BY c.created_at DESC`,
        [userId],
      ),
      query<PendingContactRow>(
        `SELECT
           c.id,
           c.contact_user_id AS peer_user_id,
           c.created_at,
           u.email,
           u.public_key
         FROM contacts c
         JOIN users u ON u.id = c.contact_user_id
         WHERE c.user_id = $1
           AND c.status = 'pending'
         ORDER BY c.created_at DESC`,
        [userId],
      ),
      query<IncomingDropRow>(
        `SELECT
           t.id,
           t.sender_id,
           u.email AS sender_email,
           t.chunk_count,
           t.total_size_bytes,
           t.burn_after_view,
           t.download_count,
           t.status,
           t.expires_at,
           t.storage_purged_at,
           t.created_at
         FROM transfers t
         LEFT JOIN users u ON u.id = t.sender_id
         WHERE t.recipient_id = $1
           AND t.direction = 'contact_drop'
         ORDER BY t.created_at DESC
         LIMIT 100`,
        [userId],
      ),
    ]);

  const selfRow = selfRes.rows[0];
  if (!selfRow) {
    throw new Error("Authenticated user account could not be found.");
  }

  const selfPubBytes = new Uint8Array(selfRow.public_key);
  const myPublicKey = encodeBase64Url(selfPubBytes);
  const myFingerprint = formatKeyFingerprint(
    await computePublicKeyFingerprint(selfPubBytes),
  );

  const acceptedContacts: AcceptedContactItem[] = await Promise.all(
    acceptedRes.rows.map(async (row) => {
      const pubBytes = new Uint8Array(row.public_key);
      return {
        id: row.id,
        contactUserId: row.contact_user_id,
        email: row.email,
        publicKey: encodeBase64Url(pubBytes),
        keyVersion: row.key_version,
        fingerprint: formatKeyFingerprint(
          await computePublicKeyFingerprint(pubBytes),
        ),
        fingerprintVerified: row.fingerprint_verified,
        createdAt: row.created_at.toISOString(),
      };
    }),
  );

  const mapPending = async (
    rows: PendingContactRow[],
    direction: "incoming" | "outgoing",
  ): Promise<PendingContactRequestItem[]> =>
    Promise.all(
      rows.map(async (row) => {
        const pubBytes = new Uint8Array(row.public_key);
        return {
          id: row.id,
          direction,
          peerUserId: row.peer_user_id,
          email: row.email,
          publicKey: encodeBase64Url(pubBytes),
          fingerprint: formatKeyFingerprint(
            await computePublicKeyFingerprint(pubBytes),
          ),
          createdAt: row.created_at.toISOString(),
        };
      }),
    );

  const [incomingRequests, outgoingRequests] = await Promise.all([
    mapPending(incomingRes.rows, "incoming"),
    mapPending(outgoingRes.rows, "outgoing"),
  ]);

  const now = new Date();
  const incomingDrops: IncomingContactDropItem[] = dropsRes.rows.map((row) => ({
    id: row.id,
    senderId: row.sender_id,
    senderEmail: row.sender_email,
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
  }));

  const accountKeys = {
    kdfSalt: selfRow.kdf_salt
      ? encodeBase64Url(new Uint8Array(selfRow.kdf_salt))
      : null,
    encryptedPrivateKey: encodeBase64Url(
      new Uint8Array(selfRow.encrypted_private_key),
    ),
  };

  return {
    myEmail: selfRow.email,
    myPublicKey,
    myFingerprint,
    acceptedContacts,
    incomingRequests,
    outgoingRequests,
    incomingDrops,
    accountKeys,
    nowMs: now.getTime(),
  };
}
