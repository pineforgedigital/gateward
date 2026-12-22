import { z } from "zod";
import {
  ATTESTATION_SIG_MAX_WIRE_BYTES,
  ATTESTATION_SIG_MIN_WIRE_BYTES,
  decodeBase64Url,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { dispatchAttestationCompletedNotification } from "@/lib/email/notifications";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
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

const submitAttestationSchema = z
  .object({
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
    signature_sha256_hex: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[0-9a-f]{64}$/,
        "signature_sha256_hex must be a 64-character lowercase SHA-256 hex digest.",
      )
      .optional(),
    signature_mode: z.enum(["drawn", "typed"]).optional(),
    signature_ephemeral_public_key: z
      .string()
      .regex(
        /^[A-Za-z0-9_-]+$/,
        "signature_ephemeral_public_key must be an unpadded Base64URL string.",
      )
      .refine((value) => {
        try {
          return decodeBase64Url(value).byteLength === X25519_PUBLIC_KEY_BYTES;
        } catch {
          return false;
        }
      }, `signature_ephemeral_public_key must decode to ${X25519_PUBLIC_KEY_BYTES} bytes.`)
      .optional(),
    encrypted_signature: z
      .string()
      .regex(
        /^[A-Za-z0-9_-]+$/,
        "encrypted_signature must be an unpadded Base64URL string.",
      )
      .refine((value) => {
        try {
          const len = decodeBase64Url(value).byteLength;
          return (
            len >= ATTESTATION_SIG_MIN_WIRE_BYTES &&
            len <= ATTESTATION_SIG_MAX_WIRE_BYTES
          );
        } catch {
          return false;
        }
      }, `encrypted_signature must decode to between ${ATTESTATION_SIG_MIN_WIRE_BYTES} and ${ATTESTATION_SIG_MAX_WIRE_BYTES} bytes.`)
      .optional(),
  })
  .superRefine((data, ctx) => {
    const hasSigSha = data.signature_sha256_hex !== undefined;
    const hasSigMode = data.signature_mode !== undefined;
    if (hasSigSha !== hasSigMode) {
      ctx.addIssue({
        code: "custom",
        path: [hasSigSha ? "signature_mode" : "signature_sha256_hex"],
        message:
          "signature_sha256_hex and signature_mode must both be provided or both omitted.",
      });
    }

    const hasEphPub = data.signature_ephemeral_public_key !== undefined;
    const hasEncSig = data.encrypted_signature !== undefined;
    if (hasEphPub !== hasEncSig) {
      ctx.addIssue({
        code: "custom",
        path: [
          hasEphPub ? "encrypted_signature" : "signature_ephemeral_public_key",
        ],
        message:
          "signature_ephemeral_public_key and encrypted_signature must both be provided or both omitted.",
      });
    }

    if ((hasEphPub || hasEncSig) && !hasSigSha) {
      ctx.addIssue({
        code: "custom",
        path: ["signature_sha256_hex"],
        message:
          "signature_sha256_hex is required when submitting an encrypted visual signature.",
      });
    }
  });

interface LockedTransferAttestRow {
  id: string;
  sender_id: string | null;
  dropbox_id: string | null;
  matter_id: string | null;
  batch_id: string | null;
  organization_id: string | null;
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
  const sigShaHex = parsed.data.signature_sha256_hex ?? null;
  const sigMode = parsed.data.signature_mode ?? null;
  const sigEphPubBuffer = parsed.data.signature_ephemeral_public_key
    ? Buffer.from(decodeBase64Url(parsed.data.signature_ephemeral_public_key))
    : null;
  const encryptedSigBuffer = parsed.data.encrypted_signature
    ? Buffer.from(decodeBase64Url(parsed.data.encrypted_signature))
    : null;
  const ipHash = hashClientIp(request);
  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);

  const outcome = await withTransaction(async (client) => {
    // Lock the transfer row directly without outer joins so sequential signers serialize cleanly
    const transferRes = await client.query<LockedTransferAttestRow>(
      `SELECT
         id,
         sender_id,
         dropbox_id,
         matter_id,
         batch_id,
         organization_id,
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
           $4::uuid,
           (SELECT d.organization_id FROM dropboxes d WHERE d.id = $2),
           (SELECT m.organization_id FROM matters m WHERE m.id = $3),
           (SELECT b.organization_id FROM dispatch_batches b WHERE b.id = $5)
         ) AS organization_id`,
      [
        transfer.id,
        transfer.dropbox_id,
        transfer.matter_id,
        transfer.organization_id,
        transfer.batch_id,
      ],
    );
    const meta = burnMetaRes.rows[0];
    if (
      meta?.manually_burned ||
      (customOrgId && (meta?.organization_id ?? null) !== customOrgId)
    ) {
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
      ...(sigShaHex && sigMode
        ? { signature_sha256_hex: sigShaHex, signature_mode: sigMode }
        : {}),
    });

    const inserted = await client.query<ExistingAttestationRow>(
      `INSERT INTO transfer_attestations (
         transfer_id,
         attestation_step,
         previous_attestation_hash,
         payload_sha256_hex,
         statement_text,
         signer_label,
         signature_sha256_hex,
         signature_mode,
         signature_ephemeral_public_key,
         encrypted_signature,
         attested_at,
         receipt_json,
         signature_b64u,
         key_id,
         ip_hash
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15)
       RETURNING attestation_step, payload_sha256_hex, receipt_json, attested_at`,
      [
        transfer.id,
        nextStep,
        previousHash,
        parsed.data.payload_sha256_hex,
        STANDARD_ATTESTATION_STATEMENT,
        normalizedSigner,
        sigShaHex,
        sigMode,
        sigEphPubBuffer,
        encryptedSigBuffer,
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
      senderId: transfer.sender_id,
      organizationId,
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

  if (outcome.senderId || outcome.organizationId) {
    dispatchAttestationCompletedNotification({
      request,
      senderId: outcome.senderId,
      organizationId: outcome.organizationId,
      transferId: id,
      step: outcome.completedCount,
      requiredCount: outcome.requiredCount,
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
