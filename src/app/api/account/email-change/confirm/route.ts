import { z } from "zod";
import { clearSessionCookie } from "@/lib/auth/session";
import { hashOpaqueToken } from "@/lib/auth/tokens";
import { updateStripeCustomerEmail } from "@/lib/billing/stripe";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const confirmEmailChangeSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

export async function POST(request: Request): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = confirmEmailChangeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: "Verification token is missing or invalid." },
      400,
    );
  }

  const tokenHash = hashOpaqueToken(parsed.data.token);
  const ipHash = hashClientIp(request);

  let outcome:
    | { ok: false; status: number; error: string }
    | {
        ok: true;
        newEmail: string;
        billingCustomerId: string | null;
      };
  try {
    outcome = await withTransaction(async (client) => {
      const tokenRes = await client.query<{
        id: string;
        user_id: string;
        new_email: string;
      }>(
        `SELECT id, user_id, new_email
         FROM email_change_tokens
         WHERE token_hash = $1
           AND consumed_at IS NULL
           AND expires_at > NOW()
         FOR UPDATE`,
        [tokenHash],
      );
      const tokenRow = tokenRes.rows[0];
      if (!tokenRow) {
        return {
          ok: false as const,
          status: 400,
          error: "Verification link is invalid, expired, or has already been used.",
        };
      }

      const dupRes = await client.query<{ id: string }>(
        `SELECT id
         FROM users
         WHERE email = $1
           AND id <> $2
         LIMIT 1`,
        [tokenRow.new_email, tokenRow.user_id],
      );
      if (dupRes.rowCount && dupRes.rowCount > 0) {
        return {
          ok: false as const,
          status: 409,
          error: "That email address is already registered to another account.",
        };
      }

      const updatedRes = await client.query<{
        billing_customer_id: string | null;
      }>(
        `UPDATE users
         SET email = $2,
             email_verified_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
           AND suspended_at IS NULL
         RETURNING billing_customer_id`,
        [tokenRow.user_id, tokenRow.new_email],
      );
      if (!updatedRes.rows[0]) {
        return {
          ok: false as const,
          status: 403,
          error: "Account is unavailable for email updates.",
        };
      }

      await client.query(
        `UPDATE email_change_tokens
         SET consumed_at = NOW()
         WHERE id = $1`,
        [tokenRow.id],
      );

      // Revoke existing sessions, API keys, and pending auth/reset challenges after email change.
      await client.query(`DELETE FROM sessions WHERE user_id = $1`, [
        tokenRow.user_id,
      ]);
      await client.query(
        `UPDATE api_keys
         SET revoked_at = NOW()
         WHERE user_id = $1
           AND revoked_at IS NULL`,
        [tokenRow.user_id],
      );
      await client.query(
        `DELETE FROM password_reset_tokens WHERE user_id = $1`,
        [tokenRow.user_id],
      );
      await client.query(
        `DELETE FROM mfa_login_challenges WHERE user_id = $1`,
        [tokenRow.user_id],
      );
      await client.query(
        `DELETE FROM recovery_challenges WHERE user_id = $1`,
        [tokenRow.user_id],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: tokenRow.user_id,
        actorUserId: tokenRow.user_id,
        eventType: "email.changed",
        targetId: tokenRow.id,
        metadata: {
          method: "verified_link",
        },
        ipHash,
      });

      return {
        ok: true as const,
        newEmail: tokenRow.new_email,
        billingCustomerId: updatedRes.rows[0]?.billing_customer_id ?? null,
      };
    });
  } catch (err) {
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === "23505") {
      return jsonNoStore(
        { error: "That email address is already registered to another account." },
        409,
      );
    }
    throw err;
  }

  if (!outcome.ok) {
    return jsonNoStore({ error: outcome.error }, outcome.status);
  }

  if (outcome.billingCustomerId) {
    await updateStripeCustomerEmail(
      outcome.billingCustomerId,
      outcome.newEmail,
    ).catch(() => undefined);
  }

  const response = jsonNoStore({
    ok: true,
    email: outcome.newEmail,
  });
  clearSessionCookie(response);
  return response;
}
