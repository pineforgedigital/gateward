import { z } from "zod";
import { hashOpaqueToken, isTokenUsable } from "@/lib/auth/tokens";
import { query } from "@/lib/db";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const validateSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

export async function POST(request: Request): Promise<Response> {
  const limited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.passwordResetComplete,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = validateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { valid: false, error: "Reset link token is missing or malformed." },
      400,
    );
  }

  const tokenHash = hashOpaqueToken(parsed.data.token);
  const res = await query<{ expires_at: Date; consumed_at: Date | null }>(
    `SELECT expires_at, consumed_at
     FROM password_reset_tokens
     WHERE token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );
  const row = res.rows[0];
  if (
    !row ||
    !isTokenUsable({ expiresAt: row.expires_at, consumedAt: row.consumed_at })
  ) {
    return jsonNoStore(
      {
        valid: false,
        error: "This password reset link is invalid or has expired.",
      },
      400,
    );
  }

  return jsonNoStore({ valid: true });
}
