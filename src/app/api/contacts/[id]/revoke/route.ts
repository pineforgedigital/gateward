import { getCurrentSession } from "@/lib/auth/session";
import { contactIdSchema } from "@/lib/contacts/validation";
import { withTransaction } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface PairUsersRow {
  user_id: string;
  contact_user_id: string;
}

export async function POST(
  _request: Request,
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

  const revoked = await withTransaction(async (client) => {
    const pairRes = await client.query<PairUsersRow>(
      `SELECT user_id, contact_user_id
       FROM contacts
       WHERE id = $1
         AND (user_id = $2 OR contact_user_id = $2)
       LIMIT 1
       FOR UPDATE`,
      [id, session.user.id],
    );

    const pair = pairRes.rows[0];
    if (!pair) {
      return false;
    }

    await client.query(
      `UPDATE contacts
       SET status = 'revoked',
           fingerprint_verified = FALSE
       WHERE (user_id = $1 AND contact_user_id = $2)
          OR (user_id = $2 AND contact_user_id = $1)`,
      [pair.user_id, pair.contact_user_id],
    );

    return true;
  });

  if (!revoked) {
    return jsonNoStore({ error: "Contact not found." }, 404);
  }

  return jsonNoStore({ revoked: true });
}
