import { getCurrentSession } from "@/lib/auth/session";
import { contactIdSchema } from "@/lib/contacts/validation";
import { withTransaction } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface AcceptedIncomingRow {
  id: string;
  user_id: string;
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

  const accepted = await withTransaction(async (client) => {
    const incomingRes = await client.query<AcceptedIncomingRow>(
      `UPDATE contacts
       SET status = 'accepted',
           fingerprint_verified = FALSE
       WHERE id = $1
         AND contact_user_id = $2
         AND status = 'pending'
       RETURNING id, user_id`,
      [id, session.user.id],
    );

    const incoming = incomingRes.rows[0];
    if (!incoming) {
      return null;
    }

    const reciprocalRes = await client.query<{ id: string }>(
      `INSERT INTO contacts (user_id, contact_user_id, status, fingerprint_verified)
       VALUES ($1, $2, 'accepted', FALSE)
       ON CONFLICT (user_id, contact_user_id)
       DO UPDATE SET status = 'accepted', fingerprint_verified = FALSE
       RETURNING id`,
      [session.user.id, incoming.user_id],
    );

    return {
      contactId: reciprocalRes.rows[0]?.id ?? incoming.id,
    };
  });

  if (!accepted) {
    return jsonNoStore(
      { error: "Pending incoming contact request not found." },
      404,
    );
  }

  return jsonNoStore({
    accepted: true,
    contact_id: accepted.contactId,
  });
}
