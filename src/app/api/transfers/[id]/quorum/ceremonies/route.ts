import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { decodeBase64Url, encodeBase64Url, X25519_PUBLIC_KEY_BYTES } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

const createCeremonySchema = z.object({
  ceremony_public_key: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, "ceremony_public_key must be unpadded Base64URL.")
    .refine((value) => {
      try {
        return decodeBase64Url(value).byteLength === X25519_PUBLIC_KEY_BYTES;
      } catch {
        return false;
      }
    }, `ceremony_public_key must decode to ${X25519_PUBLIC_KEY_BYTES} bytes.`),
  ttl_seconds: z.number().int().min(300).max(3600).default(900),
});

interface TransferQuorumRow {
  id: string;
  direction: string;
  status: string;
  expires_at: Date;
  organization_id: string | null;
  quorum_threshold: number | null;
  member_status: string | null;
}

interface EnvelopeRow {
  ephemeral_public_key: Buffer;
  wrapped_mtk: Buffer;
  share_index: number | null;
  recipient_key_version: number | null;
}

interface CeremonyRow {
  id: string;
  transfer_id: string;
  initiator_user_id: string;
  initiator_email: string;
  ceremony_public_key: Buffer;
  required_shares: number;
  expires_at: Date;
  created_at: Date;
}

interface CeremonyApprovalRow {
  ceremony_id: string;
  approver_user_id: string;
  approver_email: string;
  share_index: number | null;
  created_at: Date;
}

async function loadAuthorizedQuorumContext(transferId: string, userId: string) {
  const txRes = await query<TransferQuorumRow>(
    `SELECT
       t.id,
       t.direction,
       t.status,
       t.expires_at,
       d.organization_id,
       d.quorum_threshold,
       om.status AS member_status
     FROM transfers t
     JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN organization_members om
       ON om.organization_id = d.organization_id
      AND om.user_id = $2
     WHERE t.id = $1
     LIMIT 1`,
    [transferId, userId],
  );
  const tx = txRes.rows[0];
  if (!tx || tx.direction !== "inbound_dropbox" || !tx.organization_id) {
    return { kind: "unavailable" as const };
  }
  if (tx.status !== "active" || tx.expires_at.getTime() <= Date.now()) {
    return { kind: "unavailable" as const };
  }
  if (tx.member_status !== "active") {
    return {
      kind: "forbidden" as const,
      error: "Active organization membership is required for quorum ceremonies.",
    };
  }
  const mfaDenied = await assertOrgMemberMfa(userId, tx.organization_id);
  if (mfaDenied) {
    return {
      kind: "mfa_required" as const,
      response: mfaDenied,
    };
  }
  if (tx.quorum_threshold === null || tx.quorum_threshold < 2) {
    return {
      kind: "bad_request" as const,
      error: "This dropbox submission does not require a quorum ceremony.",
    };
  }

  const envelopeRes = await query<EnvelopeRow>(
    `SELECT ephemeral_public_key, wrapped_mtk, share_index, recipient_key_version
     FROM transfer_key_envelopes
     WHERE transfer_id = $1
       AND user_id = $2
     LIMIT 1`,
    [tx.id, userId],
  );
  const myEnvelope = envelopeRes.rows[0];
  if (!myEnvelope || myEnvelope.share_index === null) {
    return {
      kind: "forbidden" as const,
      error: "You do not hold a Shamir key share for this submission.",
    };
  }

  return {
    kind: "ok" as const,
    tx: {
      ...tx,
      organization_id: tx.organization_id,
      quorum_threshold: tx.quorum_threshold,
    },
    myEnvelope: {
      ephemeral_public_key: encodeBase64Url(
        new Uint8Array(myEnvelope.ephemeral_public_key),
      ),
      wrapped_share: encodeBase64Url(new Uint8Array(myEnvelope.wrapped_mtk)),
      share_index: myEnvelope.share_index,
      recipient_key_version: myEnvelope.recipient_key_version ?? 1,
    },
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return unavailableResponse();
  }

  const authCtx = await loadAuthorizedQuorumContext(id, session.user.id);
  if (authCtx.kind === "unavailable") {
    return unavailableResponse();
  }
  if (authCtx.kind === "forbidden") {
    return jsonNoStore({ error: authCtx.error }, 403);
  }
  if (authCtx.kind === "mfa_required") {
    return authCtx.response;
  }
  if (authCtx.kind === "bad_request") {
    return jsonNoStore({ error: authCtx.error }, 400);
  }

  const [ceremoniesRes, approvalsRes] = await Promise.all([
    query<CeremonyRow>(
      `SELECT
         qc.id,
         qc.transfer_id,
         qc.initiator_user_id,
         u.email AS initiator_email,
         qc.ceremony_public_key,
         qc.required_shares,
         qc.expires_at,
         qc.created_at
       FROM quorum_ceremonies qc
       JOIN users u ON u.id = qc.initiator_user_id
       JOIN organization_members om
         ON om.organization_id = $2
        AND om.user_id = qc.initiator_user_id
        AND om.status = 'active'
       WHERE qc.transfer_id = $1
         AND qc.expires_at > NOW()
       ORDER BY qc.created_at DESC`,
      [id, authCtx.tx.organization_id],
    ),
    query<CeremonyApprovalRow>(
      `SELECT
         qca.ceremony_id,
         qca.approver_user_id,
         u.email AS approver_email,
         tke.share_index,
         qca.created_at
       FROM quorum_ceremony_approvals qca
       JOIN quorum_ceremonies qc ON qc.id = qca.ceremony_id
       JOIN users u ON u.id = qca.approver_user_id
       JOIN organization_members om
         ON om.organization_id = $2
        AND om.user_id = qca.approver_user_id
        AND om.status = 'active'
       JOIN transfer_key_envelopes tke
         ON tke.transfer_id = qc.transfer_id
        AND tke.user_id = qca.approver_user_id
        AND tke.share_index IS NOT NULL
       WHERE qc.transfer_id = $1
         AND qc.expires_at > NOW()
         AND qca.approver_user_id <> qc.initiator_user_id
       ORDER BY qca.created_at ASC`,
      [id, authCtx.tx.organization_id],
    ),
  ]);

  const approvalsByCeremony = new Map<
    string,
    {
      approver_user_id: string;
      approver_email: string;
      share_index: number;
      created_at: string;
    }[]
  >();
  for (const row of approvalsRes.rows) {
    if (row.share_index === null) continue;
    const list = approvalsByCeremony.get(row.ceremony_id) ?? [];
    list.push({
      approver_user_id: row.approver_user_id,
      approver_email: row.approver_email,
      share_index: row.share_index,
      created_at: row.created_at.toISOString(),
    });
    approvalsByCeremony.set(row.ceremony_id, list);
  }

  return jsonNoStore({
    transfer_id: id,
    quorum_threshold: authCtx.tx.quorum_threshold,
    my_envelope: authCtx.myEnvelope,
    ceremonies: ceremoniesRes.rows.map((c) => {
      const approvals = approvalsByCeremony.get(c.id) ?? [];
      return {
        id: c.id,
        transfer_id: c.transfer_id,
        initiator_user_id: c.initiator_user_id,
        initiator_email: c.initiator_email,
        ceremony_public_key: encodeBase64Url(new Uint8Array(c.ceremony_public_key)),
        required_shares: c.required_shares,
        required_peer_approvals: Math.max(0, c.required_shares - 1),
        valid_peer_approvals: approvals.length,
        valid_total_shares: 1 + approvals.length,
        approvals,
        expires_at: c.expires_at.toISOString(),
        created_at: c.created_at.toISOString(),
      };
    }),
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.transferResume,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return unavailableResponse();
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createCeremonySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid quorum ceremony request body.",
      },
      400,
    );
  }

  const authCtx = await loadAuthorizedQuorumContext(id, session.user.id);
  if (authCtx.kind === "unavailable") {
    return unavailableResponse();
  }
  if (authCtx.kind === "forbidden") {
    return jsonNoStore({ error: authCtx.error }, 403);
  }
  if (authCtx.kind === "mfa_required") {
    return authCtx.response;
  }
  if (authCtx.kind === "bad_request") {
    return jsonNoStore({ error: authCtx.error }, 400);
  }

  const created = await withTransaction(async (client) => {
    const insertRes = await client.query<{
      id: string;
      required_shares: number;
      expires_at: Date;
      created_at: Date;
    }>(
      `INSERT INTO quorum_ceremonies (
         transfer_id,
         initiator_user_id,
         ceremony_public_key,
         required_shares,
         expires_at
       )
       VALUES (
         $1,
         $2,
         $3,
         $4,
         LEAST($5::timestamptz, NOW() + make_interval(secs => $6))
       )
       RETURNING id, required_shares, expires_at, created_at`,
      [
        id,
        session.user.id,
        Buffer.from(decodeBase64Url(parsed.data.ceremony_public_key)),
        authCtx.tx.quorum_threshold,
        authCtx.tx.expires_at.toISOString(),
        parsed.data.ttl_seconds,
      ],
    );
    return insertRes.rows[0]!;
  });

  return jsonNoStore(
    {
      ceremony: {
        id: created.id,
        transfer_id: id,
        initiator_user_id: session.user.id,
        ceremony_public_key: parsed.data.ceremony_public_key,
        required_shares: created.required_shares,
        required_peer_approvals: Math.max(0, created.required_shares - 1),
        valid_peer_approvals: 0,
        valid_total_shares: 1,
        expires_at: created.expires_at.toISOString(),
        created_at: created.created_at.toISOString(),
      },
      my_envelope: authCtx.myEnvelope,
    },
    201,
  );
}
