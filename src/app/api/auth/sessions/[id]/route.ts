import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const sessionIdSchema = z.string().uuid();

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id } = await context.params;
  if (!sessionIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid session identifier." }, 400);
  }

  if (id === session.sessionId) {
    return jsonNoStore(
      { error: "Use sign out to terminate your current active session." },
      400,
    );
  }

  const ipHash = hashClientIp(request);
  const revoked = await withTransaction(async (client) => {
    const res = await client.query<{ id: string }>(
      `DELETE FROM sessions
       WHERE id = $1
         AND user_id = $2
       RETURNING id`,
      [id, session.user.id],
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "session.revoked",
      targetId: row.id,
      metadata: {
        mode: "single",
        revoked_count: 1,
      },
      ipHash,
    });

    return row;
  });

  if (!revoked) {
    return jsonNoStore({ error: "Session not found." }, 404);
  }

  return jsonNoStore({
    id: revoked.id,
    revoked: true,
  });
}
