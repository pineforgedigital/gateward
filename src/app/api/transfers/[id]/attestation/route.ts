import { resolveAuthContext } from "@/lib/auth/context";
import { query } from "@/lib/db";
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface AttestationLookupRow {
  receipt_json: SignedAttestationEnvelope;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "audit:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  const res = await query<AttestationLookupRow>(
    `SELECT ta.receipt_json
     FROM transfer_attestations ta
     JOIN transfers t ON t.id = ta.transfer_id
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     WHERE t.id = $1
       AND (
         t.sender_id = $2
         OR t.recipient_id = $2
         OR (
           COALESCE(d.organization_id, m.organization_id) IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = COALESCE(d.organization_id, m.organization_id)
               AND om.user_id = $2
               AND om.status = 'active'
               AND om.role IN ('owner', 'admin')
           )
         )
       )
     LIMIT 1`,
    [id, session.user.id],
  );

  const row = res.rows[0];
  if (!row) {
    return jsonNoStore(
      { error: "Attestation certificate not found for this transfer." },
      404,
    );
  }

  const url = new URL(request.url);
  if (url.searchParams.get("download") === "1") {
    return new Response(JSON.stringify(row.receipt_json, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="gateward-attestation-${id}.json"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return jsonNoStore(row.receipt_json);
}
