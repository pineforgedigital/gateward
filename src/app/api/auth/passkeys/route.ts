import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface PasskeyListRow {
  id: string;
  label: string | null;
  prf_supported: boolean;
  prf_enrolled_at: Date | null;
  created_at: Date;
  last_used_at: Date | null;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const result = await query<PasskeyListRow>(
    `SELECT id, label, prf_supported, prf_enrolled_at, created_at, last_used_at
     FROM passkeys
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [session.user.id],
  );

  return jsonNoStore({
    passkeys: result.rows.map((row) => ({
      id: row.id,
      label: row.label,
      prfSupported: row.prf_supported,
      prfEnrolled: row.prf_enrolled_at !== null,
      createdAt: row.created_at.toISOString(),
      lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
    })),
  });
}
