import { decodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { verifyAckToken } from "@/lib/transfers/ack-token";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { submitAckSchema, transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface AckTransferRow {
  id: string;
  organization_id: string | null;
  sender_id: string | null;
  status: string;
  expires_at: Date;
  manually_burned: boolean;
}

interface InsertedAckRow {
  id: string;
  created_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.transferAck);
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

  const parsed = submitAckSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid acknowledgement payload.",
      },
      400,
    );
  }

  if (!verifyAckToken(parsed.data.ack_token, id)) {
    return jsonNoStore(
      {
        error: "Invalid or expired acknowledgement token.",
        code: "INVALID_ACK_TOKEN",
      },
      401,
    );
  }

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  const transferRes = await query<AckTransferRow>(
    `SELECT
       t.id,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id) AS organization_id,
       t.sender_id,
       t.status,
       t.expires_at,
       EXISTS (
         SELECT 1
         FROM audit_events ae
         WHERE ae.transfer_id = t.id
           AND ae.event_type = 'burned_manual'
       ) AS manually_burned
     FROM transfers t
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     LEFT JOIN dispatch_batches b ON b.id = t.batch_id
     WHERE t.id = $1
     LIMIT 1`,
    [id],
  );

  const transfer = transferRes.rows[0];
  if (
    !transfer ||
    (customOrgId && transfer.organization_id !== customOrgId) ||
    transfer.sender_id === null ||
    (transfer.status !== "active" && transfer.status !== "burned") ||
    transfer.expires_at.getTime() <= Date.now() ||
    transfer.manually_burned
  ) {
    return unavailableResponse();
  }

  const ephPubBuf = Buffer.from(decodeBase64Url(parsed.data.ephemeral_public_key));
  const encAckBuf = Buffer.from(decodeBase64Url(parsed.data.encrypted_ack));

  const insertedRes = await query<InsertedAckRow>(
    `INSERT INTO transfer_acknowledgements (
       transfer_id,
       ephemeral_public_key,
       encrypted_ack
     )
     VALUES ($1, $2, $3)
     ON CONFLICT (transfer_id) DO NOTHING
     RETURNING id, created_at`,
    [transfer.id, ephPubBuf, encAckBuf],
  );

  const inserted = insertedRes.rows[0];
  if (!inserted) {
    return jsonNoStore(
      {
        error: "An acknowledgement has already been submitted for this transfer.",
        code: "ACK_ALREADY_SUBMITTED",
      },
      409,
    );
  }

  return jsonNoStore(
    {
      ok: true,
      id: inserted.id,
      created_at: inserted.created_at.toISOString(),
    },
    201,
  );
}
