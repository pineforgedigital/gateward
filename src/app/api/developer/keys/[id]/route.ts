import { apiKeyIdSchema } from "@/lib/auth/api-keys";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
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

  const res = await query<{ id: string; revoked_at: Date }>(
    `UPDATE api_keys
     SET revoked_at = COALESCE(revoked_at, NOW())
     WHERE id = $1
       AND user_id = $2
     RETURNING id, revoked_at`,
    [id, session.user.id],
  );

  const row = res.rows[0];
  if (!row) {
    return jsonNoStore({ error: "API key not found." }, 404);
  }

  return jsonNoStore({
    id: row.id,
    revoked: true,
    revoked_at: row.revoked_at.toISOString(),
  });
}
