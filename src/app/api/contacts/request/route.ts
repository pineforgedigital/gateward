import { getCurrentSession } from "@/lib/auth/session";
import {
  contactRequestSchema,
  formatKeyFingerprint,
} from "@/lib/contacts/validation";
import { computePublicKeyFingerprint, encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import {
  checkContactRequestEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

class ContactConflictError extends Error {}

interface TargetUserRow {
  id: string;
  email: string;
  public_key: Buffer;
}

interface ExistingPairRow {
  id: string;
  status: "pending" | "accepted" | "revoked";
}

interface InsertedContactRow {
  id: string;
  status: string;
  created_at: Date;
}

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.contactRequest,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = contactRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid contact request payload.",
      },
      400,
    );
  }

  const targetRes = await query<TargetUserRow>(
    `SELECT id, email, public_key
     FROM users
     WHERE LOWER(email) = $1
     LIMIT 1`,
    [parsed.data.email],
  );

  const target = targetRes.rows[0];
  if (!target) {
    return jsonNoStore(
      { error: "No Gateward account found for that email address." },
      404,
    );
  }

  if (target.id === session.user.id) {
    return jsonNoStore(
      { error: "You cannot add yourself as a contact." },
      400,
    );
  }

  const countRes = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM contacts
     WHERE user_id = $1
       AND status IN ('pending', 'accepted')`,
    [session.user.id],
  );
  const violation = checkContactRequestEntitlement(
    session.user.planTier,
    countRes.rows[0]?.count ?? 0,
  );
  if (violation) {
    return planUpgradeRequiredResponse(violation);
  }

  try {
    const created = await withTransaction(async (client) => {
      const existing = await client.query<ExistingPairRow>(
        `SELECT id, status
         FROM contacts
         WHERE (user_id = $1 AND contact_user_id = $2)
            OR (user_id = $2 AND contact_user_id = $1)
         FOR UPDATE`,
        [session.user.id, target.id],
      );

      if (existing.rows.some((row) => row.status === "accepted")) {
        throw new ContactConflictError("You are already paired with this contact.");
      }
      if (existing.rows.some((row) => row.status === "pending")) {
        throw new ContactConflictError(
          "A pairing request between these accounts is already pending.",
        );
      }

      if (existing.rows.length > 0) {
        await client.query(
          `DELETE FROM contacts
           WHERE (user_id = $1 AND contact_user_id = $2)
              OR (user_id = $2 AND contact_user_id = $1)`,
          [session.user.id, target.id],
        );
      }

      const inserted = await client.query<InsertedContactRow>(
        `INSERT INTO contacts (user_id, contact_user_id, status, fingerprint_verified)
         VALUES ($1, $2, 'pending', FALSE)
         RETURNING id, status, created_at`,
        [session.user.id, target.id],
      );

      const row = inserted.rows[0];
      if (!row) {
        throw new Error("Failed to create contact request.");
      }
      return row;
    });

    const targetPubBytes = new Uint8Array(target.public_key);
    const fingerprint = formatKeyFingerprint(
      await computePublicKeyFingerprint(targetPubBytes),
    );

    return jsonNoStore(
      {
        contact: {
          id: created.id,
          peerUserId: target.id,
          email: target.email,
          publicKey: encodeBase64Url(targetPubBytes),
          fingerprint,
          status: created.status,
          createdAt: created.created_at.toISOString(),
        },
      },
      201,
    );
  } catch (error) {
    if (error instanceof ContactConflictError) {
      return jsonNoStore({ error: error.message }, 409);
    }
    throw error;
  }
}
