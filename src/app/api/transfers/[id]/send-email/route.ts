import { getCurrentSession } from "@/lib/auth/session";
import { query, withTransaction } from "@/lib/db";
import { sendEmail } from "@/lib/email/mailer";
import { renderSplitKeyHandoffEmail } from "@/lib/email/templates";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import {
  evaluateRecipientDomainAgainstPolicy,
  loadEffectiveTransferPolicyForUser,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { verifyRecipientEmailHash } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  sendTransferEmailSchema,
  transferIdSchema,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface ClaimedEmailTransferRow {
  id: string;
  delivery_mode: string;
  recipient_email_hash: string | null;
  burn_after_view: boolean;
  expires_at: Date;
  pin_required: boolean;
  email_sent_at: Date | null;
  sender_email: string;
  org_name: string | null;
  brand_accent_hex: string | null;
}

function resolveAppOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  const scopeHintRes = await query<{
    batch_id: string | null;
    org_id: string | null;
  }>(
    `SELECT
       t.batch_id,
       COALESCE(t.organization_id, m.organization_id, t.storage_org_id) AS org_id
     FROM transfers t
     LEFT JOIN matters m ON m.id = t.matter_id
     WHERE t.id = $1
       AND t.sender_id = $2
     LIMIT 1`,
    [id, session.user.id],
  );
  const scopeHint = scopeHintRes.rows[0];

  const limited = await enforceUserRateLimit(
    session.user.id,
    scopeHint?.batch_id ? RATE_LIMITS.batchSendEmail : RATE_LIMITS.sendEmail,
  );
  if (limited) return limited;

  const containmentHit = await checkActiveSentinelContainment({
    targetType: "user",
    targetId: session.user.id,
    actions: ["link_creation_pause", "upload_cooldown"],
    actor: {
      userId: session.user.id,
      email: session.user.email,
      emailVerifiedAt: session.user.emailVerifiedAt,
    },
  });
  if (containmentHit) {
    return sentinelContainmentResponse(containmentHit);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = sendTransferEmailSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid email delivery parameters.",
      },
      400,
    );
  }

  const { recipient_email, key_a } = parsed.data;

  if (scopeHint) {
    const mfaDenied = await assertOrgMemberMfa(
      session.user.id,
      scopeHint.org_id,
    );
    if (mfaDenied) return mfaDenied;

    const effectivePolicy = await loadEffectiveTransferPolicyForUser(
      session.user.id,
      scopeHint.org_id,
    );
    const domainCheck = evaluateRecipientDomainAgainstPolicy(
      effectivePolicy,
      recipient_email,
    );
    if (!domainCheck.ok) {
      return policyViolationResponse(domainCheck.violation);
    }
  }

  const claim = await withTransaction(async (client) => {
    const res = await client.query<ClaimedEmailTransferRow>(
      `SELECT
         t.id,
         t.delivery_mode,
         t.recipient_email_hash,
         t.burn_after_view,
         t.expires_at,
         (t.pin_verifier_hash IS NOT NULL AND t.pin_salt IS NOT NULL) AS pin_required,
         t.email_sent_at,
         u.email AS sender_email,
         u.org_name,
         u.brand_accent_hex
       FROM transfers t
       JOIN users u ON u.id = t.sender_id
       WHERE t.id = $1
         AND t.sender_id = $2
         AND t.status = 'active'
         AND t.expires_at > NOW()
       FOR UPDATE OF t`,
      [id, session.user.id],
    );

    const row = res.rows[0];
    if (!row) {
      return { kind: "not_found" as const };
    }
    if (row.delivery_mode !== "split_key_email" || !row.recipient_email_hash) {
      return { kind: "wrong_mode" as const };
    }
    if (row.email_sent_at !== null) {
      return { kind: "already_sent" as const };
    }
    if (
      !verifyRecipientEmailHash(
        recipient_email,
        row.id,
        row.recipient_email_hash,
      )
    ) {
      return { kind: "email_mismatch" as const };
    }

    await client.query(
      `UPDATE transfers SET email_sent_at = NOW() WHERE id = $1`,
      [row.id],
    );

    return { kind: "claimed" as const, row };
  });

  if (claim.kind === "not_found") {
    return jsonNoStore(
      { error: "Active transfer not found or no longer available." },
      404,
    );
  }
  if (claim.kind === "wrong_mode") {
    return jsonNoStore(
      { error: "Transfer is not configured for Split-Key email delivery." },
      400,
    );
  }
  if (claim.kind === "already_sent") {
    return jsonNoStore(
      { error: "Handoff email has already been dispatched for this transfer." },
      409,
    );
  }
  if (claim.kind === "email_mismatch") {
    return jsonNoStore(
      { error: "Recipient email does not match transfer commitment." },
      403,
    );
  }

  const appOrigin = resolveAppOrigin(request);
  const handoffUrl = `${appOrigin}/d/${claim.row.id}#${key_a}`;
  const message = renderSplitKeyHandoffEmail({
    to: recipient_email,
    handoffUrl,
    senderEmail: claim.row.sender_email,
    orgName: claim.row.org_name,
    brandAccentHex: claim.row.brand_accent_hex,
    expiresAtIso: claim.row.expires_at.toISOString(),
    burnAfterView: claim.row.burn_after_view,
    pinRequired: claim.row.pin_required,
  });

  // Dispatch strictly in-memory via SMTP transport; never persist split-key fragments to background_jobs.
  try {
    await sendEmail(message);
  } catch {
    await query(`UPDATE transfers SET email_sent_at = NULL WHERE id = $1`, [
      claim.row.id,
    ]).catch(() => undefined);

    return jsonNoStore(
      {
        error:
          "Email delivery is temporarily unavailable. Share the magic link manually or retry.",
        code: "EMAIL_TRANSPORT_UNAVAILABLE",
      },
      503,
    );
  }

  return jsonNoStore({
    sent: true,
    queued: false,
    transfer_uuid: claim.row.id,
  });
}
