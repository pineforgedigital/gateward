import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import {
  decodeBase64Url,
  WRAPPED_QUORUM_SHARE_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

function exactBytesSchema(bytes: number, label: string) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be unpadded Base64URL.`)
    .refine((value) => {
      try {
        return decodeBase64Url(value).byteLength === bytes;
      } catch {
        return false;
      }
    }, `${label} must decode to ${bytes} bytes.`);
}

const approveCeremonySchema = z.object({
  ephemeral_public_key: exactBytesSchema(
    X25519_PUBLIC_KEY_BYTES,
    "ephemeral_public_key",
  ),
  rewrapped_share: exactBytesSchema(
    WRAPPED_QUORUM_SHARE_BYTES,
    "rewrapped_share",
  ),
});

interface LockedTransferRow {
  id: string;
  direction: string;
  status: string;
  expires_at: Date;
  organization_id: string | null;
  quorum_threshold: number | null;
}

interface LockedCeremonyRow {
  id: string;
  transfer_id: string;
  initiator_user_id: string;
  required_shares: number;
  expires_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; ceremonyId: string }> },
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

  const { id: transferId, ceremonyId } = await context.params;
  if (
    !transferIdSchema.safeParse(transferId).success ||
    !transferIdSchema.safeParse(ceremonyId).success
  ) {
    return unavailableResponse();
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = approveCeremonySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid quorum approval payload.",
      },
      400,
    );
  }

  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const txRes = await client.query<LockedTransferRow>(
      `SELECT
         t.id,
         t.direction,
         t.status,
         t.expires_at,
         d.organization_id,
         d.quorum_threshold
       FROM transfers t
       JOIN dropboxes d ON d.id = t.dropbox_id
       WHERE t.id = $1
       FOR UPDATE OF t`,
      [transferId],
    );
    const tx = txRes.rows[0];
    if (
      !tx ||
      tx.direction !== "inbound_dropbox" ||
      !tx.organization_id ||
      tx.quorum_threshold === null ||
      tx.quorum_threshold < 2 ||
      tx.status !== "active" ||
      tx.expires_at.getTime() <= Date.now()
    ) {
      return { kind: "unavailable" as const };
    }

    const memberRes = await client.query<{ status: string }>(
      `SELECT status
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
       LIMIT 1`,
      [tx.organization_id, session.user.id],
    );
    if (memberRes.rows[0]?.status !== "active") {
      return {
        kind: "error" as const,
        status: 403,
        error: "Active organization membership is required to approve a quorum ceremony.",
      };
    }

    const mfaDenied = await assertOrgMemberMfa(
      session.user.id,
      tx.organization_id,
      client,
    );
    if (mfaDenied) {
      return { kind: "mfa_required" as const, response: mfaDenied };
    }

    const envelopeRes = await client.query<{ share_index: number | null }>(
      `SELECT share_index
       FROM transfer_key_envelopes
       WHERE transfer_id = $1
         AND user_id = $2
       LIMIT 1`,
      [tx.id, session.user.id],
    );
    if (!envelopeRes.rows[0] || envelopeRes.rows[0].share_index === null) {
      return {
        kind: "error" as const,
        status: 403,
        error: "You do not hold a Shamir key envelope for this submission.",
      };
    }

    const ceremonyRes = await client.query<LockedCeremonyRow>(
      `SELECT id, transfer_id, initiator_user_id, required_shares, expires_at
       FROM quorum_ceremonies
       WHERE id = $1
         AND transfer_id = $2
       FOR UPDATE`,
      [ceremonyId, tx.id],
    );
    const ceremony = ceremonyRes.rows[0];
    if (!ceremony || ceremony.expires_at.getTime() <= Date.now()) {
      return { kind: "unavailable" as const };
    }

    if (ceremony.initiator_user_id === session.user.id) {
      return {
        kind: "error" as const,
        status: 400,
        error:
          "Ceremony initiator already holds a local share; ask another active member to approve.",
      };
    }

    const insertRes = await client.query<{ ceremony_id: string }>(
      `INSERT INTO quorum_ceremony_approvals (
         ceremony_id,
         approver_user_id,
         ephemeral_public_key,
         rewrapped_share
       )
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (ceremony_id, approver_user_id) DO NOTHING
       RETURNING ceremony_id`,
      [
        ceremony.id,
        session.user.id,
        Buffer.from(decodeBase64Url(parsed.data.ephemeral_public_key)),
        Buffer.from(decodeBase64Url(parsed.data.rewrapped_share)),
      ],
    );
    if (insertRes.rowCount !== 1) {
      return {
        kind: "error" as const,
        status: 409,
        error: "You have already approved this quorum ceremony.",
      };
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "org",
      scopeId: tx.organization_id,
      actorUserId: session.user.id,
      eventType: "quorum.approved",
      targetId: tx.id,
      metadata: {
        ceremony_id: ceremony.id,
        transfer_id: tx.id,
      },
      ipHash,
    });

    const validCountRes = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM quorum_ceremony_approvals qca
       JOIN organization_members om
         ON om.organization_id = $2
        AND om.user_id = qca.approver_user_id
        AND om.status = 'active'
       JOIN transfer_key_envelopes tke
         ON tke.transfer_id = $3
        AND tke.user_id = qca.approver_user_id
        AND tke.share_index IS NOT NULL
       WHERE qca.ceremony_id = $1
         AND qca.approver_user_id <> $4`,
      [ceremony.id, tx.organization_id, tx.id, ceremony.initiator_user_id],
    );
    const validPeerApprovals = validCountRes.rows[0]?.count ?? 0;

    return {
      kind: "ok" as const,
      ceremonyId: ceremony.id,
      transferId: tx.id,
      requiredShares: ceremony.required_shares,
      validPeerApprovals,
    };
  });

  if (outcome.kind === "unavailable") {
    return unavailableResponse();
  }
  if (outcome.kind === "mfa_required") {
    return outcome.response;
  }
  if (outcome.kind === "error") {
    return jsonNoStore({ error: outcome.error }, outcome.status);
  }

  return jsonNoStore({
    ok: true,
    ceremony_id: outcome.ceremonyId,
    transfer_id: outcome.transferId,
    required_shares: outcome.requiredShares,
    valid_peer_approvals: outcome.validPeerApprovals,
    valid_total_shares: 1 + outcome.validPeerApprovals,
  });
}
