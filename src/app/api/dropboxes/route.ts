import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { loadOwnerDropboxesWorkspace } from "@/lib/dropboxes/queries";
import {
  computeLiveDropboxStatus,
  createDropboxSchema,
} from "@/lib/dropboxes/validation";
import {
  checkDropboxCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface CreatedDropboxRow {
  id: string;
  title: string;
  max_size_bytes: string;
  max_submissions: number;
  submission_count: number;
  status: string;
  expires_at: Date;
  created_at: Date;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const workspace = await loadOwnerDropboxesWorkspace(session.user.id);
  return jsonNoStore({
    dropboxes: workspace.dropboxes,
    inbound_transfers: workspace.inboundTransfers,
    account_keys: workspace.accountKeys,
  });
}

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createDropboxSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid dropbox parameters.",
      },
      400,
    );
  }

  const { title, max_size_bytes, max_submissions, ttl_seconds } = parsed.data;

  const activeRes = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM dropboxes
     WHERE owner_id = $1
       AND status = 'active'
       AND expires_at > NOW()`,
    [session.user.id],
  );
  const violation = checkDropboxCreateEntitlement(session.user.planTier, {
    maxSizeBytes: max_size_bytes,
    ttlSeconds: ttl_seconds,
    currentActiveDropboxes: activeRes.rows[0]?.count ?? 0,
  });
  if (violation) {
    return planUpgradeRequiredResponse(violation);
  }

  const result = await query<CreatedDropboxRow>(
    `INSERT INTO dropboxes (
       owner_id,
       title,
       max_size_bytes,
       max_submissions,
       status,
       expires_at
     )
     VALUES (
       $1,
       $2,
       $3,
       $4,
       'active',
       NOW() + make_interval(secs => $5)
     )
     RETURNING
       id,
       title,
       max_size_bytes,
       max_submissions,
       submission_count,
       status,
       expires_at,
       created_at`,
    [session.user.id, title, max_size_bytes, max_submissions, ttl_seconds],
  );

  const row = result.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Failed to create dropbox." }, 500);
  }

  return jsonNoStore(
    {
      dropbox: {
        id: row.id,
        title: row.title,
        maxSizeBytes: Number(row.max_size_bytes),
        maxSubmissions: row.max_submissions,
        submissionCount: row.submission_count,
        status: row.status,
        liveStatus: computeLiveDropboxStatus({
          status: row.status,
          expiresAt: row.expires_at,
        }),
        expiresAt: row.expires_at.toISOString(),
        createdAt: row.created_at.toISOString(),
      },
    },
    201,
  );
}
