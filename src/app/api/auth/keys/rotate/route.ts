import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import {
  decodeBase64Url,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

function base64UrlByteRange(min: number, max: number, label: string) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be unpadded Base64URL.`)
    .refine((value) => {
      try {
        const len = decodeBase64Url(value).byteLength;
        return len >= min && len <= max;
      } catch {
        return false;
      }
    }, `${label} has an invalid byte length.`);
}

const rotateIdentityKeySchema = z.object({
  public_key: base64UrlByteRange(
    X25519_PUBLIC_KEY_BYTES,
    X25519_PUBLIC_KEY_BYTES,
    "public_key",
  ),
  encrypted_private_key: base64UrlByteRange(48, 512, "encrypted_private_key"),
  recovery_encrypted_private_key: base64UrlByteRange(
    48,
    512,
    "recovery_encrypted_private_key",
  )
    .nullable()
    .optional(),
});

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.auth,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = rotateIdentityKeySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid key rotation parameters.",
      },
      400,
    );
  }

  const {
    public_key,
    encrypted_private_key,
    recovery_encrypted_private_key,
  } = parsed.data;

  const newPubBuf = Buffer.from(decodeBase64Url(public_key));
  const newEncPrivBuf = Buffer.from(decodeBase64Url(encrypted_private_key));
  const newRecPrivBuf = recovery_encrypted_private_key
    ? Buffer.from(decodeBase64Url(recovery_encrypted_private_key))
    : null;
  const ipHash = hashClientIp(request);

  const result = await withTransaction(async (client) => {
    const existingRes = await client.query<{
      id: string;
      version: number;
      status: string;
      public_key: Buffer;
    }>(
      `SELECT id, version, status, public_key
       FROM user_keys
       WHERE user_id = $1
       ORDER BY version DESC
       FOR UPDATE`,
      [session.user.id],
    );

    const activeRow = existingRes.rows.find((r) => r.status === "active");
    if (activeRow && activeRow.public_key.equals(newPubBuf)) {
      return {
        kind: "bad_request" as const,
        error: "New identity public key must differ from the active key.",
      };
    }

    const previousVersion = activeRow?.version ?? existingRes.rows[0]?.version ?? 0;
    const maxVersion = existingRes.rows[0]?.version ?? 0;
    const nextVersion = maxVersion + 1;

    await client.query(
      `UPDATE user_keys
       SET status = 'decrypt_only',
           rotated_at = COALESCE(rotated_at, NOW())
       WHERE user_id = $1
         AND status = 'active'`,
      [session.user.id],
    );

    const insertedRes = await client.query<{
      id: string;
      version: number;
      created_at: Date;
    }>(
      `INSERT INTO user_keys (
         user_id,
         version,
         public_key,
         encrypted_private_key,
         recovery_encrypted_private_key,
         status
       )
       VALUES ($1, $2, $3, $4, $5, 'active')
       RETURNING id, version, created_at`,
      [session.user.id, nextVersion, newPubBuf, newEncPrivBuf, newRecPrivBuf],
    );
    const inserted = insertedRes.rows[0]!;

    await client.query(
      `UPDATE users
       SET public_key = $2,
           encrypted_private_key = $3,
           recovery_encrypted_private_key = COALESCE($4, recovery_encrypted_private_key),
           updated_at = NOW()
       WHERE id = $1`,
      [session.user.id, newPubBuf, newEncPrivBuf, newRecPrivBuf],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "identity_key.rotated",
      targetId: inserted.id,
      metadata: {
        previous_version: previousVersion,
        new_version: inserted.version,
      },
      ipHash,
    });

    return {
      kind: "ok" as const,
      id: inserted.id,
      version: inserted.version,
      previousVersion,
      createdAt: inserted.created_at.toISOString(),
    };
  });

  if (result.kind === "bad_request") {
    return jsonNoStore({ error: result.error }, 400);
  }

  return jsonNoStore({
    ok: true,
    id: result.id,
    version: result.version,
    previous_version: result.previousVersion,
    public_key,
    status: "active",
    created_at: result.createdAt,
  });
}
