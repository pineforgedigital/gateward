import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import {
  batchIdSchema,
  type BatchDetailResponse,
  type BatchDropboxItem,
  type BatchStatus,
  type BatchTransferItem,
} from "@/lib/batches/validation";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { computeLiveDropboxStatus } from "@/lib/dropboxes/validation";
import { computeLiveTransferStatus } from "@/lib/transfers/status";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface BatchAccessRow {
  id: string;
  creator_user_id: string;
  organization_id: string | null;
  organization_name: string | null;
  matter_id: string | null;
  target_dropbox_id: string | null;
  mode: "transfer" | "dropbox_invite";
  encrypted_batch_label: Buffer | null;
  recipient_count: number;
  dispatched_count: number;
  status: BatchStatus;
  created_at: Date;
  revoked_at: Date | null;
  member_status: string | null;
}

interface BatchTransferRow {
  id: string;
  status: string;
  download_count: number;
  require_attestation: boolean;
  attested_at: Date | null;
  expires_at: Date;
  created_at: Date;
  encrypted_sender_label: Buffer | null;
}

interface BatchDropboxRow {
  id: string;
  title: string;
  submission_count: number;
  max_submissions: number;
  status: string;
  expires_at: Date;
  created_at: Date;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const { id } = await context.params;
  if (!batchIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid batch identifier." }, 400);
  }

  const batchRes = await query<BatchAccessRow>(
    `SELECT
       b.id,
       b.creator_user_id,
       b.organization_id,
       o.name AS organization_name,
       b.matter_id,
       b.target_dropbox_id,
       b.mode,
       b.encrypted_batch_label,
       b.recipient_count,
       b.dispatched_count,
       b.status,
       b.created_at,
       b.revoked_at,
       om.status AS member_status
     FROM dispatch_batches b
     LEFT JOIN organizations o ON o.id = b.organization_id
     LEFT JOIN organization_members om
       ON om.organization_id = b.organization_id
      AND om.user_id = $2
     WHERE b.id = $1
     LIMIT 1`,
    [id, session.user.id],
  );
  const row = batchRes.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Dispatch batch not found." }, 404);
  }
  const canAccess = row.organization_id
    ? row.member_status === "active"
    : row.creator_user_id === session.user.id;
  if (!canAccess) {
    return jsonNoStore({ error: "Dispatch batch not found." }, 404);
  }
  const scopeDenied = assertApiKeyOrgAccess(session, row.organization_id);
  if (scopeDenied) return scopeDenied;

  const [txRes, boxRes] = await Promise.all([
    query<BatchTransferRow>(
      `SELECT
         t.id,
         t.status,
         t.download_count,
         t.require_attestation,
         ta.attested_at,
         t.expires_at,
         t.created_at,
         t.encrypted_sender_label
       FROM transfers t
       LEFT JOIN LATERAL (
         SELECT MAX(ta_row.attested_at) AS attested_at
         FROM transfer_attestations ta_row
         WHERE ta_row.transfer_id = t.id
       ) ta ON TRUE
       WHERE t.batch_id = $1
       ORDER BY t.created_at ASC`,
      [id],
    ),
    query<BatchDropboxRow>(
      `SELECT id, title, submission_count, max_submissions, status, expires_at, created_at
       FROM dropboxes
       WHERE batch_id = $1
       ORDER BY created_at ASC`,
      [id],
    ),
  ]);

  const now = new Date();
  let pending = 0;
  let active = 0;
  let viewed = 0;
  let attested = 0;
  let burned = 0;
  let expired = 0;

  const isCreator = row.creator_user_id === session.user.id;
  const transfers: BatchTransferItem[] = txRes.rows.map((t) => {
    const liveStatus = computeLiveTransferStatus(
      {
        status: t.status,
        downloadCount: t.download_count,
        expiresAt: t.expires_at,
      },
      now,
    );
    if (liveStatus === "pending") pending += 1;
    else if (liveStatus === "active") active += 1;
    else if (liveStatus === "viewed") viewed += 1;
    else if (liveStatus === "burned") burned += 1;
    else expired += 1;

    if (t.attested_at) attested += 1;

    return {
      id: t.id,
      status: t.status,
      liveStatus,
      downloadCount: t.download_count,
      requireAttestation: t.require_attestation,
      attestedAt: t.attested_at ? t.attested_at.toISOString() : null,
      expiresAt: t.expires_at.toISOString(),
      createdAt: t.created_at.toISOString(),
      encryptedSenderLabel:
        isCreator && t.encrypted_sender_label
          ? encodeBase64Url(new Uint8Array(t.encrypted_sender_label))
          : null,
    };
  });

  let dropboxSubmissions = 0;
  const dropboxes: BatchDropboxItem[] = boxRes.rows.map((d) => {
    dropboxSubmissions += d.submission_count;
    return {
      id: d.id,
      title: d.title,
      submissionCount: d.submission_count,
      maxSubmissions: d.max_submissions,
      liveStatus: computeLiveDropboxStatus(
        { status: d.status, expiresAt: d.expires_at },
        now,
      ),
      expiresAt: d.expires_at.toISOString(),
      createdAt: d.created_at.toISOString(),
    };
  });

  const detail: BatchDetailResponse = {
    batch: {
      id: row.id,
      creatorUserId: row.creator_user_id,
      organizationId: row.organization_id,
      organizationName: row.organization_name,
      matterId: row.matter_id,
      targetDropboxId: row.target_dropbox_id,
      mode: row.mode,
      encryptedBatchLabel:
        isCreator && row.encrypted_batch_label
          ? encodeBase64Url(new Uint8Array(row.encrypted_batch_label))
          : null,
      recipientCount: row.recipient_count,
      dispatchedCount: row.dispatched_count,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
      counts: {
        totalTransfers: transfers.length,
        pending,
        active,
        viewed,
        attested,
        burned,
        expired,
        totalDropboxes: dropboxes.length,
        dropboxSubmissions,
      },
    },
    transfers,
    dropboxes,
  };

  return jsonNoStore(detail);
}
