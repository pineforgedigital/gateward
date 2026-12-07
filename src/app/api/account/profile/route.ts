import { getCurrentSession } from "@/lib/auth/session";
import { updateProfileSchema } from "@/lib/auth/validation";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ProfileRow {
  first_name: string | null;
  last_name: string | null;
  email: string;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  return jsonNoStore({
    ok: true,
    profile: {
      first_name: session.user.firstName ?? null,
      last_name: session.user.lastName ?? null,
      email: session.user.email,
    },
  });
}

export async function PATCH(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.accountProfileUpdate,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateProfileSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid profile name values.",
      },
      400,
    );
  }

  const { first_name: firstName, last_name: lastName } = parsed.data;
  const ipHash = hashClientIp(request);

  const row = await withTransaction(async (client) => {
    const updated = await client.query<ProfileRow>(
      `UPDATE users
       SET first_name = $1,
           last_name = $2,
           updated_at = NOW()
       WHERE id = $3
       RETURNING first_name, last_name, email`,
      [firstName, lastName, session.user.id],
    );
    const profileRow = updated.rows[0];
    if (!profileRow) {
      return null;
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "account.profile_updated",
      targetId: session.user.id,
      metadata: { updated: true },
      ipHash,
    });

    return profileRow;
  });

  if (!row) {
    return jsonNoStore({ error: "Account not found." }, 404);
  }

  return jsonNoStore({
    ok: true,
    profile: {
      first_name: row.first_name,
      last_name: row.last_name,
      email: row.email,
    },
  });
}
