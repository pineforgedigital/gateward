import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { decodeBase64Url, PRF_SALT_BYTES } from "@/lib/crypto";
import { query } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const MIN_WRAPPED_VAULT_KEY_BYTES = 64;
const MAX_WRAPPED_VAULT_KEY_BYTES = 512;

const enrollPrfSchema = z.object({
  credential_id: z
    .string()
    .trim()
    .min(1, "Credential identifier is required.")
    .max(512, "Credential identifier is too long."),
  prf_salt: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, "prf_salt must be unpadded Base64URL.")
    .refine((value) => {
      try {
        return decodeBase64Url(value).byteLength === PRF_SALT_BYTES;
      } catch {
        return false;
      }
    }, `prf_salt must decode to exactly ${PRF_SALT_BYTES} bytes.`),
  prf_wrapped_vault_key: z
    .string()
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "prf_wrapped_vault_key must be unpadded Base64URL.",
    )
    .refine((value) => {
      try {
        const len = decodeBase64Url(value).byteLength;
        return (
          len >= MIN_WRAPPED_VAULT_KEY_BYTES &&
          len <= MAX_WRAPPED_VAULT_KEY_BYTES
        );
      } catch {
        return false;
      }
    }, `prf_wrapped_vault_key must decode to ${MIN_WRAPPED_VAULT_KEY_BYTES}..${MAX_WRAPPED_VAULT_KEY_BYTES} bytes.`),
});

const disablePrfSchema = z.object({
  credential_id: z
    .string()
    .trim()
    .min(1, "Credential identifier is required.")
    .max(512, "Credential identifier is too long."),
});

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.passkeyPrfEnroll,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = enrollPrfSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid Passkey PRF enrollment payload.",
      },
      400,
    );
  }

  const { credential_id, prf_salt, prf_wrapped_vault_key } = parsed.data;
  const prfSaltBuf = Buffer.from(decodeBase64Url(prf_salt));
  const wrappedVaultBuf = Buffer.from(decodeBase64Url(prf_wrapped_vault_key));

  const updated = await query<{
    id: string;
    label: string | null;
    prf_supported: boolean;
    prf_enrolled_at: Date;
  }>(
    `UPDATE passkeys
     SET prf_supported = TRUE,
         prf_salt = $3,
         prf_wrapped_vault_key = $4,
         prf_enrolled_at = NOW()
     WHERE id = $1
       AND user_id = $2
     RETURNING id, label, prf_supported, prf_enrolled_at`,
    [credential_id, session.user.id, prfSaltBuf, wrappedVaultBuf],
  );

  const row = updated.rows[0];
  if (!row) {
    return jsonNoStore(
      { error: "Passkey credential not found for this account." },
      404,
    );
  }

  return jsonNoStore({
    enrolled: true,
    credential_id: row.id,
    prf_supported: row.prf_supported,
    prf_enrolled_at: row.prf_enrolled_at.toISOString(),
  });
}

export async function DELETE(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.passkeyPrfEnroll,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = disablePrfSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid credential identifier for PRF removal.",
      },
      400,
    );
  }

  const cleared = await query<{ id: string }>(
    `UPDATE passkeys
     SET prf_salt = NULL,
         prf_wrapped_vault_key = NULL,
         prf_enrolled_at = NULL
     WHERE id = $1
       AND user_id = $2
     RETURNING id`,
    [parsed.data.credential_id, session.user.id],
  );

  if (cleared.rowCount !== 1) {
    return jsonNoStore(
      { error: "Passkey credential not found for this account." },
      404,
    );
  }

  return jsonNoStore({
    enrolled: false,
    credential_id: parsed.data.credential_id,
  });
}
