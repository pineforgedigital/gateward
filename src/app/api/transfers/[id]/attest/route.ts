import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { signTransferAttestation } from "@/lib/receipts/ed25519";
import {
  STANDARD_ATTESTATION_STATEMENT,
  type SignedAttestationEnvelope,
} from "@/lib/receipts/verify";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { verifyAttestToken } from "@/lib/transfers/attest-token";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

const submitAttestationSchema = z.object({
  attest_token: z.string().trim().min(16).max(256),
  payload_sha256_hex: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[0-9a-f]{64}$/,
      "payload_sha256_hex must be a 64-character lowercase SHA-256 hex digest.",
    ),
  signer_label: z
    .string()
    .trim()
    .max(80, "Signer label must be 80 characters or fewer.")
    .refine(
      (v) => !/[\u0000-\u001F\u007F]/.test(v),
      "Signer label contains invalid control characters.",
    )
    .optional(),
});

interface AttestTransferRow {
  id: string;
  sender_id: string | null;
  organization_id: string | null;
  status: string;
  require_attestation: boolean;
  expires_at: Date;
  manually_burned: boolean;
}

interface ExistingAttestationRow {
  receipt_json: SignedAttestationEnvelope;
  attested_at: Date;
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

  const parsed = submitAttestationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid attestation payload.",
      },
      400,
    );
  }

  if (!verifyAttestToken(parsed.data.attest_token, id)) {
    return jsonNoStore(
      {
        error: "Invalid or expired attestation token.",
        code: "INVALID_ATTEST_TOKEN",
      },
      401,
    );
  }

  const transferRes = await query<AttestTransferRow>(
    `SELECT
       t.id,
       t.sender_id,
       COALESCE(d.organization_id, m.organization_id) AS organization_id,
       t.status,
       t.require_attestation,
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
     WHERE t.id = $1
     LIMIT 1`,
    [id],
  );

  const transfer = transferRes.rows[0];
  if (
    !transfer ||
    !transfer.require_attestation ||
    (transfer.status !== "active" && transfer.status !== "burned") ||
    transfer.expires_at.getTime() <= Date.now() ||
    transfer.manually_burned
  ) {
    return unavailableResponse();
  }

  // Return existing signed certificate cleanly if already attested
  const existingCheck = await query<ExistingAttestationRow>(
    `SELECT receipt_json, attested_at
     FROM transfer_attestations
     WHERE transfer_id = $1
     LIMIT 1`,
    [id],
  );
  if (existingCheck.rows[0]) {
    return jsonNoStore({
      ok: true,
      already_attested: true,
      attestation: existingCheck.rows[0].receipt_json,
    });
  }

  const attestedAtIso = new Date().toISOString();
  const normalizedSigner =
    parsed.data.signer_label && parsed.data.signer_label.length > 0
      ? parsed.data.signer_label
      : null;

  const signedEnvelope = await signTransferAttestation({
    version: "gateward-attestation-v1",
    transfer_id: transfer.id,
    payload_sha256_hex: parsed.data.payload_sha256_hex,
    statement_text: STANDARD_ATTESTATION_STATEMENT,
    signer_label: normalizedSigner,
    attested_at: attestedAtIso,
    issued_at: attestedAtIso,
  });

  const ipHash = hashClientIp(request);

  const result = await withTransaction(async (client) => {
    const inserted = await client.query<ExistingAttestationRow>(
      `INSERT INTO transfer_attestations (
         transfer_id,
         payload_sha256_hex,
         statement_text,
         signer_label,
         attested_at,
         receipt_json,
         signature_b64u,
         key_id,
         ip_hash
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
       ON CONFLICT (transfer_id) DO NOTHING
       RETURNING receipt_json, attested_at`,
      [
        transfer.id,
        parsed.data.payload_sha256_hex,
        STANDARD_ATTESTATION_STATEMENT,
        normalizedSigner,
        attestedAtIso,
        JSON.stringify(signedEnvelope),
        signedEnvelope.signature,
        signedEnvelope.key_id,
        ipHash,
      ],
    );

    if (inserted.rows.length === 0) {
      const winner = await client.query<ExistingAttestationRow>(
        `SELECT receipt_json, attested_at
         FROM transfer_attestations
         WHERE transfer_id = $1
         LIMIT 1`,
        [transfer.id],
      );
      return {
        alreadyAttested: true as const,
        envelope: winner.rows[0]!.receipt_json,
      };
    }

    await insertAuditEvent(client, {
      transferId: transfer.id,
      eventType: "attested",
      ipHash,
    });

    if (transfer.organization_id || transfer.sender_id) {
      await insertGovernanceAuditEvent(client, {
        scopeType: transfer.organization_id ? "org" : "user",
        scopeId: transfer.organization_id ?? transfer.sender_id!,
        actorUserId: transfer.sender_id,
        eventType: "transfer.attested",
        targetId: transfer.id,
        metadata: {
          payload_sha256_hex: parsed.data.payload_sha256_hex,
          key_id: signedEnvelope.key_id,
        },
        ipHash,
      });
    }

    await enqueueWebhookEvent(client, {
      userId: transfer.sender_id,
      organizationId: transfer.organization_id,
      eventType: "transfer.attested",
      data: {
        transfer_id: transfer.id,
        payload_sha256_hex: parsed.data.payload_sha256_hex,
        attested_at: attestedAtIso,
      },
    });

    return {
      alreadyAttested: false as const,
      envelope: inserted.rows[0]!.receipt_json,
    };
  });

  return jsonNoStore(
    {
      ok: true,
      already_attested: result.alreadyAttested,
      attestation: result.envelope,
    },
    result.alreadyAttested ? 200 : 201,
  );
}
