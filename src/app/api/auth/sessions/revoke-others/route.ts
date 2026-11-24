import { getCurrentSession } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const ipHash = hashClientIp(request);
  const revokedCount = await withTransaction(async (client) => {
    const delRes = await client.query<{ id: string }>(
      `DELETE FROM sessions
       WHERE user_id = $1
         AND id <> $2
       RETURNING id`,
      [session.user.id, session.sessionId],
    );
    const count = delRes.rowCount ?? 0;

    if (count > 0) {
      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: session.user.id,
        actorUserId: session.user.id,
        eventType: "session.revoked",
        targetId: session.sessionId,
        metadata: {
          mode: "revoke_others",
          revoked_count: count,
        },
        ipHash,
      });
    }

    return count;
  });

  return jsonNoStore({
    revoked_count: revokedCount,
  });
}
