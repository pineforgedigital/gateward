import { apiKeyIdSchema } from "@/lib/auth/api-keys";
import { getCurrentSession } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id } = await context.params;
  if (!apiKeyIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid API key identifier." }, 400);
  }

  const ipHash = hashClientIp(request);
  const row = await withTransaction(async (client) => {
    const prevRes = await client.query<{
      id: string;
      organization_id: string | null;
      key_prefix: string;
      revoked_at: Date | null;
    }>(
      `SELECT id, organization_id, key_prefix, revoked_at
       FROM api_keys
       WHERE id = $1
         AND user_id = $2
       FOR UPDATE`,
      [id, session.user.id],
    );
    const existing = prevRes.rows[0];
    if (!existing) {
      return null;
    }

    if (existing.revoked_at) {
      return { id: existing.id, revoked_at: existing.revoked_at };
    }

    const updRes = await client.query<{ id: string; revoked_at: Date }>(
      `UPDATE api_keys
       SET revoked_at = NOW()
       WHERE id = $1
       RETURNING id, revoked_at`,
      [existing.id],
    );
    const saved = updRes.rows[0]!;

    await insertGovernanceAuditEvent(client, {
      scopeType: existing.organization_id ? "org" : "user",
      scopeId: existing.organization_id ?? session.user.id,
      actorUserId: session.user.id,
      eventType: "apikey.revoked",
      targetId: saved.id,
      metadata: {
        key_prefix: existing.key_prefix,
      },
      ipHash,
    });

    return saved;
  });

  if (!row) {
    return jsonNoStore({ error: "API key not found." }, 404);
  }

  return jsonNoStore({
    id: row.id,
    revoked: true,
    revoked_at: row.revoked_at.toISOString(),
  });
}
