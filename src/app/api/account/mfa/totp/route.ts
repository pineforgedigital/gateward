import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const [totpRes, backupRes] = await Promise.all([
    query<{ enabled_at: Date | null }>(
      `SELECT enabled_at
       FROM user_totp_mfa
       WHERE user_id = $1
       LIMIT 1`,
      [session.user.id],
    ),
    query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM user_totp_backup_codes
       WHERE user_id = $1 AND used_at IS NULL`,
      [session.user.id],
    ),
  ]);

  const enabledAt = totpRes.rows[0]?.enabled_at ?? null;
  return jsonNoStore({
    enabled: Boolean(enabledAt),
    enabled_at: enabledAt ? enabledAt.toISOString() : null,
    remaining_backup_codes: enabledAt ? Number(backupRes.rows[0]?.count ?? 0) : 0,
  });
}
