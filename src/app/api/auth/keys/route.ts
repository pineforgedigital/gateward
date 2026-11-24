import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface UserKeyRow {
  version: number;
  status: string;
  public_key: Buffer;
  encrypted_private_key: Buffer;
  created_at: Date;
  rotated_at: Date | null;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const [userRes, keysRes] = await Promise.all([
    query<{ kdf_salt: Buffer | null }>(
      `SELECT kdf_salt
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [session.user.id],
    ),
    query<UserKeyRow>(
      `SELECT version, status, public_key, encrypted_private_key, created_at, rotated_at
       FROM user_keys
       WHERE user_id = $1
         AND status IN ('active', 'decrypt_only')
       ORDER BY version DESC`,
      [session.user.id],
    ),
  ]);

  const user = userRes.rows[0];
  if (!user) {
    return jsonNoStore({ error: "Account not found." }, 404);
  }

  const activeKey = keysRes.rows.find((k) => k.status === "active");

  return jsonNoStore({
    kdf_salt: user.kdf_salt
      ? encodeBase64Url(new Uint8Array(user.kdf_salt))
      : null,
    active_version: activeKey?.version ?? 1,
    keys: keysRes.rows.map((k) => ({
      version: k.version,
      status: k.status,
      public_key: encodeBase64Url(new Uint8Array(k.public_key)),
      encrypted_private_key: encodeBase64Url(
        new Uint8Array(k.encrypted_private_key),
      ),
      created_at: k.created_at.toISOString(),
      rotated_at: k.rotated_at ? k.rotated_at.toISOString() : null,
    })),
  });
}
