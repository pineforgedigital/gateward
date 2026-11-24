import { resolveAuthContext } from "@/lib/auth/context";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid dropbox identifier." }, 400);
  }

  const result = await query<{ id: string; status: string }>(
    `UPDATE dropboxes d
     SET status = 'closed'
     WHERE d.id = $1
       AND (
         (d.organization_id IS NULL AND d.owner_id = $2)
         OR (
           d.organization_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = d.organization_id
               AND om.user_id = $2
               AND om.status = 'active'
               AND om.role IN ('owner', 'admin')
           )
         )
       )
     RETURNING d.id, d.status`,
    [id, session.user.id],
  );

  const row = result.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Dropbox not found." }, 404);
  }

  return jsonNoStore({
    id: row.id,
    status: row.status,
  });
}
