import {
  assertTransferApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface AttestationLookupRow {
  sender_id: string | null;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  resolved_org_id: string | null;
  attestation_step: number;
  required_attestation_count: number;
  receipt_json: SignedAttestationEnvelope;
  signature_ephemeral_public_key: Buffer | null;
  encrypted_signature: Buffer | null;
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
    `SELECT
       t.sender_id,
       t.direction,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id) AS resolved_org_id,
       ta.attestation_step,
       t.required_attestation_count,
       ta.receipt_json,
       ta.signature_ephemeral_public_key,
       ta.encrypted_signature
     FROM transfer_attestations ta
     JOIN transfers t ON t.id = ta.transfer_id
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     LEFT JOIN dispatch_batches b ON b.id = t.batch_id
     WHERE t.id = $1
       AND (
         t.sender_id = $2
         OR (
           COALESCE(t.organization_id, d.organization_id) IS NULL
           AND t.recipient_id = $2
         )
         OR (
           COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id) IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id)
               AND om.user_id = $2
               AND om.status = 'active'
               AND om.role IN ('owner', 'admin')
           )
         )
       )
     ORDER BY ta.attestation_step ASC`,
    [id, session.user.id],
  );

  if (res.rows.length === 0) {
    return jsonNoStore(
      { error: "Attestation certificate not found for this transfer." },
      404,
    );
  }
  const scopeDenied = assertTransferApiKeyOrgAccess(session, {
    direction: res.rows[0]!.direction,
    resolvedOrgId: res.rows[0]!.resolved_org_id,
  });
  if (scopeDenied) return scopeDenied;

  const url = new URL(request.url);
  const stepParam = url.searchParams.get("step");
  let selectedRow = res.rows[res.rows.length - 1]!;
  if (stepParam) {
    const parsedStep = Number.parseInt(stepParam, 10);
    if (!Number.isFinite(parsedStep) || parsedStep < 1) {
      return jsonNoStore({ error: "Invalid step parameter." }, 400);
    }
    const found = res.rows.find((r) => r.attestation_step === parsedStep);
    if (!found) {
      return jsonNoStore(
        { error: `Attestation step ${parsedStep} not found.` },
        404,
      );
    }
    selectedRow = found;
  }

  if (url.searchParams.get("download") === "1") {
    const filename =
      res.rows.length > 1 || stepParam
        ? `gateward-attestation-${id}-step-${selectedRow.attestation_step}.json`
        : `gateward-attestation-${id}.json`;
    return new Response(JSON.stringify(selectedRow.receipt_json, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const signatureEnvelopes: Record<
    string,
    { ephemeral_public_key: string; encrypted_signature: string }
  > = {};
  for (const row of res.rows) {
    if (
      row.sender_id === session.user.id &&
      row.signature_ephemeral_public_key &&
      row.encrypted_signature
    ) {
      signatureEnvelopes[String(row.attestation_step)] = {
        ephemeral_public_key: encodeBase64Url(
          new Uint8Array(row.signature_ephemeral_public_key),
        ),
        encrypted_signature: encodeBase64Url(
          new Uint8Array(row.encrypted_signature),
        ),
      };
    }
  }

  return jsonNoStore({
    ...selectedRow.receipt_json,
    required_attestation_count: selectedRow.required_attestation_count,
    completed_count: res.rows.length,
    attestations: res.rows.map((r) => r.receipt_json),
    signature_envelopes: signatureEnvelopes,
  });
}
