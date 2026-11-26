import { z } from "zod";
import { withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { signTransferAttestation } from "@/lib/receipts/ed25519";
import {
  computeAttestationEnvelopeHash,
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

interface LockedTransferAttestRow {
  id: string;
  sender_id: string | null;
  dropbox_id: string | null;
  matter_id: string | null;
  status: string;
  require_attestation: boolean;
  required_attestation_count: number;
  expires_at: Date;
}

interface ExistingAttestationRow {
  attestation_step: number;
  payload_sha256_hex: string;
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

  const normalizedSigner =
    parsed.data.signer_label && parsed.data.signer_label.length > 0
      ? parsed.data.signer_label
      : null;
  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    // Lock the transfer row directly without outer joins so sequential signers serialize cleanly
    const transferRes = await client.query<LockedTransferAttestRow>(
      `SELECT
         id,
         sender_id,
         dropbox_id,
         matter_id,
         status,
         require_attestation,
         required_attestation_count,
         expires_at
       FROM transfers
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );

    const transfer = transferRes.rows[0];
    if (
      !transfer ||
      !transfer.require_attestation ||
      (transfer.status !== "active" && transfer.status !== "burned") ||
      transfer.expires_at.getTime() <= Date.now()
    ) {
      return { kind: "unavailable" as const };
    }

    const burnMetaRes = await client.query<{
      manually_burned: boolean;
      organization_id: string | null;
    }>(
      `SELECT
         EXISTS (
           SELECT 1
           FROM audit_events ae
           WHERE ae.transfer_id = $1
             AND ae.event_type = 'burned_manual'
         ) AS manually_burned,
         COALESCE(
           (SELECT d.organization_id FROM dropboxes d WHERE d.id = $2),
           (SELECT m.organization_id FROM matters m WHERE m.id = $3)
         ) AS organization_id`,
      [transfer.id, transfer.dropbox_id, transfer.matter_id],
    );
    const meta = burnMetaRes.rows[0];
    if (meta?.manually_burned) {
      return { kind: "unavailable" as const };
    }

    const organizationId = meta?.organization_id ?? null;
    const requiredCount = Math.max(1, transfer.required_attestation_count ?? 1);

    const existingRes = await client.query<ExistingAttestationRow>(
      `SELECT
         attestation_step,
         payload_sha256_hex,
         receipt_json,
         attested_at
       FROM transfer_attestations
       WHERE transfer_id = $1
       ORDER BY attestation_step ASC`,
      [transfer.id],
    );

    const existingRows = existingRes.rows;
    const existingEnvelopes = existingRows.map((r) => r.receipt_json);

    if (existingRows.length >= requiredCount) {
      if (requiredCount === 1) {
        return {
          kind: "already_attested" as const,
          envelope: existingEnvelopes[0]!,
          attestations: existingEnvelopes,
          requiredCount,
        };
      }
      return {
        kind: "quota_met" as const,
        attestations: existingEnvelopes,
        requiredCount,
      };
    }

    if (
      existingRows.length > 0 &&
      existingRows[0]!.payload_sha256_hex !== parsed.data.payload_sha256_hex
    ) {
      return {
        kind: "digest_mismatch" as const,
        expectedSha: existingRows[0]!.payload_sha256_hex,
      };
    }

    const nextStep = existingRows.length + 1;
    const previousHash =
      existingRows.length > 0
        ? await computeAttestationEnvelopeHash(
            existingRows[existingRows.length - 1]!.receipt_json,
          )
        : null;
    const attestedAtIso = new Date().toISOString();

    const signedEnvelope = await signTransferAttestation({
      version: "gateward-attestation-v1",
      transfer_id: transfer.id,
      payload_sha256_hex: parsed.data.payload_sha256_hex,
      statement_text: STANDARD_ATTESTATION_STATEMENT,
      signer_label: normalizedSigner,
      attested_at: attestedAtIso,
      issued_at: attestedAtIso,
      attestation_step: nextStep,
      required_attestation_count: requiredCount,
      previous_attestation_hash: previousHash,
    });

    const inserted = await client.query<ExistingAttestationRow>(
      `INSERT INTO transfer_attestations (
         transfer_id,
         attestation_step,
         previous_attestation_hash,
         payload_sha256_hex,
         statement_text,
         signer_label,
         attested_at,
         receipt_json,
         signature_b64u,
         key_id,
         ip_hash
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
       RETURNING attestation_step, payload_sha256_hex, receipt_json, attested_at`,
      [
        transfer.id,
        nextStep,
        previousHash,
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

    const newEnvelope = inserted.rows[0]!.receipt_json;
    const allEnvelopes = [...existingEnvelopes, newEnvelope];

    await insertAuditEvent(client, {
      transferId: transfer.id,
      eventType: "attested",
      ipHash,
    });

    if (organizationId || transfer.sender_id) {
      await insertGovernanceAuditEvent(client, {
        scopeType: organizationId ? "org" : "user",
        scopeId: organizationId ?? transfer.sender_id!,
        actorUserId: transfer.sender_id,
        eventType: "transfer.attested",
        targetId: transfer.id,
        metadata: {
          payload_sha256_hex: parsed.data.payload_sha256_hex,
          key_id: signedEnvelope.key_id,
          attestation_step: nextStep,
          required_attestation_count: requiredCount,
        },
        ipHash,
      });
    }

    await enqueueWebhookEvent(client, {
      userId: transfer.sender_id,
      organizationId,
      eventType: "transfer.attested",
      data: {
        transfer_id: transfer.id,
        payload_sha256_hex: parsed.data.payload_sha256_hex,
        attested_at: attestedAtIso,
        attestation_step: nextStep,
        required_attestation_count: requiredCount,
      },
    });

    return {
      kind: "created" as const,
      envelope: newEnvelope,
      attestations: allEnvelopes,
      completedCount: nextStep,
      requiredCount,
    };
  });

  if (outcome.kind === "unavailable") {
    return unavailableResponse();
  }

  if (outcome.kind === "digest_mismatch") {
    return jsonNoStore(
      {
        error:
          "Submitted payload SHA-256 does not match the initial signer attestation digest.",
        code: "ATTESTATION_DIGEST_MISMATCH",
      },
      409,
    );
  }

  if (outcome.kind === "quota_met") {
    return jsonNoStore(
      {
        error: "All required attestations have already been recorded.",
        code: "ATTESTATION_QUOTA_MET",
        completed_count: outcome.attestations.length,
        required_attestation_count: outcome.requiredCount,
        attestations: outcome.attestations,
      },
      409,
    );
  }

  if (outcome.kind === "already_attested") {
    return jsonNoStore({
      ok: true,
      already_attested: true,
      attestation: outcome.envelope,
      attestations: outcome.attestations,
      completed_count: outcome.attestations.length,
      required_attestation_count: outcome.requiredCount,
    });
  }

  return jsonNoStore(
    {
      ok: true,
      already_attested: false,
      attestation: outcome.envelope,
      attestations: outcome.attestations,
      completed_count: outcome.completedCount,
      required_attestation_count: outcome.requiredCount,
    },
    201,
  );
}
