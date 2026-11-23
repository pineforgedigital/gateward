import { getCurrentSession } from "@/lib/auth/session";
import {
  contactIdSchema,
  verifyContactSchema,
} from "@/lib/contacts/validation";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id } = await context.params;
  if (!contactIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid contact identifier." }, 400);
  }

  let rawBody: unknown = {};
  const textBody = await request.text();
  if (textBody.trim().length > 0) {
    try {
      rawBody = JSON.parse(textBody);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
  }

  const parsed = verifyContactSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid fingerprint verification payload.",
      },
      400,
    );
  }

  const updated = await query<{ id: string; fingerprint_verified: boolean }>(
    `UPDATE contacts
     SET fingerprint_verified = $3
     WHERE id = $1
       AND user_id = $2
       AND status = 'accepted'
     RETURNING id, fingerprint_verified`,
    [id, session.user.id, parsed.data.verified],
  );

  const row = updated.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Accepted contact not found." }, 404);
  }

  return jsonNoStore({
    id: row.id,
    fingerprint_verified: row.fingerprint_verified,
  });
}
