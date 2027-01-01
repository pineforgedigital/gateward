import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { generateOpaqueToken, hashOpaqueToken } from "@/lib/auth/tokens";
import { emailSchema } from "@/lib/auth/validation";
import { query, withTransaction } from "@/lib/db";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { renderEmailChangeVerificationEmail } from "@/lib/email/templates";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import { isEmailDomainBlocked } from "@/lib/operator/blocklist";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const emailChangeRequestSchema = z.object({
  new_email: emailSchema,
});

function resolveAppOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.emailChangeRequest,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = emailChangeRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Enter a valid new email address.",
      },
      400,
    );
  }

  const newEmail = parsed.data.new_email;
  if (newEmail === session.user.email.toLowerCase()) {
    return jsonNoStore(
      { error: "New email address must differ from your current email." },
      400,
    );
  }
  if (isOperatorEmail(newEmail) || (await isEmailDomainBlocked(newEmail))) {
    return jsonNoStore(
      { error: "That email address cannot be used for this account." },
      403,
    );
  }

  const duplicateRes = await query<{ id: string }>(
    `SELECT id
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [newEmail],
  );
  if (duplicateRes.rowCount && duplicateRes.rowCount > 0) {
    return jsonNoStore(
      { error: "That email address is already associated with an account." },
      409,
    );
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = hashOpaqueToken(rawToken);

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE email_change_tokens
       SET consumed_at = NOW()
       WHERE user_id = $1
         AND consumed_at IS NULL`,
      [session.user.id],
    );
    await client.query(
      `INSERT INTO email_change_tokens (user_id, new_email, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes')`,
      [session.user.id, newEmail, tokenHash],
    );
  });

  const verifyUrl = `${resolveAppOrigin(request)}/verify-email#${rawToken}`;
  const msg = renderEmailChangeVerificationEmail({
    to: newEmail,
    verifyUrl,
  });
  await sendEmailWithRetryFallback(msg);

  return jsonNoStore({
    ok: true,
    pending_email: newEmail,
  });
}
