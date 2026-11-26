import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface SessionListRow {
  id: string;
  user_agent_family: string | null;
  ip_hash_prefix: string | null;
  created_at: Date;
  last_seen_at: Date;
  expires_at: Date;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const res = await query<SessionListRow>(
    `SELECT
       id,
       user_agent_family,
       ip_hash_prefix,
       created_at,
       last_seen_at,
       expires_at
     FROM sessions
     WHERE user_id = $1
       AND expires_at > NOW()
     ORDER BY last_seen_at DESC`,
    [session.user.id],
  );

  return jsonNoStore({
    serverNowMs: Date.now(),
    sessions: res.rows.map((row) => ({
      id: row.id,
      userAgentFamily: row.user_agent_family ?? "Unknown client",
      ipHashPrefix: row.ip_hash_prefix,
      createdAt: row.created_at.toISOString(),
      lastSeenAt: row.last_seen_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
      isCurrent: row.id === session.sessionId,
    })),
  });
}
