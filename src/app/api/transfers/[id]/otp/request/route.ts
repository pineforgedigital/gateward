import { randomInt } from "node:crypto";
import { hashOtpCode } from "@/lib/auth/password";
import { query, withTransaction } from "@/lib/db";
import { sendEmail } from "@/lib/email/mailer";
import { renderRevealOtpEmail } from "@/lib/email/templates";
import { isRequestFromVerifiedOperator } from "@/lib/operator/auth";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { hashClientIp, verifyRecipientEmailHash } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import {
  enforceIpRateLimit,
  enforceTransferRateLimit,
  RATE_LIMITS,
} from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import {
  requestOtpSchema,
  transferIdSchema,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

const UNIFORM_OTP_RESPONSE = {
  ok: true,
  message:
    "If this email matches the intended recipient, a 6-digit verification code has been sent.",
} as const;

interface OtpTransferLookupRow {
  id: string;
  organization_id: string | null;
  status: string;
  expires_at: Date;
  available_at: Date | null;
  max_downloads: number | null;
  download_count: number;
  delivery_mode: "magic_link" | "split_key_email";
  server_key_share: Buffer | null;
  recipient_email_hash: string | null;
  org_name: string | null;
  brand_accent_hex: string | null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const ipHash = hashClientIp(request);
  const isVerifiedOperator = await isRequestFromVerifiedOperator(request);
  const opActor = isVerifiedOperator ? { isVerifiedOperator: true } : undefined;
  const guestThrottleHit = await checkActiveSentinelContainment({
    targetType: "ip_hash",
    targetId: ipHash,
    actions: ["guest_access_throttle"],
    actor: opActor,
  });
  if (guestThrottleHit) {
    return sentinelContainmentResponse(guestThrottleHit);
  }

  const ipLimited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.otpRequestIp,
  );
  if (ipLimited) return ipLimited;

  const powBlocked = await enforcePow(request, "otp_request");
  if (powBlocked) return powBlocked;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore(UNIFORM_OTP_RESPONSE);
  }

  const resourceHit = await checkActiveSentinelContainment({
    targetType: "resource",
    targetId: id,
    actions: ["upload_cooldown", "guest_access_throttle"],
    actor: opActor,
  });
  if (resourceHit) {
    return sentinelContainmentResponse(resourceHit);
  }

  const txLimited = await enforceTransferRateLimit(
    id,
    RATE_LIMITS.otpRequestTransfer,
  );
  if (txLimited) return txLimited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = requestOtpSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Enter a valid email address.",
      },
      400,
    );
  }

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  const lookup = await query<OtpTransferLookupRow>(
    `SELECT
       t.id,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id) AS organization_id,
       t.status,
       t.expires_at,
       t.available_at,
       t.max_downloads,
       t.download_count,
       t.delivery_mode,
       t.server_key_share,
       t.recipient_email_hash,
       u.org_name,
       u.brand_accent_hex
     FROM transfers t
     LEFT JOIN users u ON u.id = t.sender_id
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     LEFT JOIN dispatch_batches b ON b.id = t.batch_id
     WHERE t.id = $1
     LIMIT 1`,
    [id],
  );

  const row = lookup.rows[0];
  if (
    !row ||
    (customOrgId && row.organization_id !== customOrgId) ||
    row.status !== "active" ||
    row.expires_at.getTime() <= Date.now() ||
    (row.max_downloads !== null && row.download_count >= row.max_downloads)
  ) {
    return unavailableResponse();
  }

  if (row.available_at && row.available_at.getTime() > Date.now()) {
    return jsonNoStore(
      {
        error: "Transfer is not yet available.",
        code: "TRANSFER_NOT_YET_AVAILABLE",
        available_at: row.available_at.toISOString(),
      },
      425,
    );
  }

  if (
    row.delivery_mode !== "split_key_email" ||
    !row.server_key_share ||
    !row.recipient_email_hash ||
    !verifyRecipientEmailHash(parsed.data.email, row.id, row.recipient_email_hash)
  ) {
    if (
      row.delivery_mode === "split_key_email" &&
      row.server_key_share &&
      row.recipient_email_hash
    ) {
      void emitSentinelSignal({
        signalType: "transfer.otp_failed",
        severity: "low",
        routeKey: "POST /api/transfers/[id]/otp/request",
        statusCode: 200,
        ruleKey: "transfer.pin_otp_probe",
        actor: opActor,
        ipHash,
        targetType: "ip_hash",
        targetId: ipHash,
        metadata: { attempt_kind: "otp_request_email_mismatch" },
      }).catch(() => undefined);
    }
    return jsonNoStore(UNIFORM_OTP_RESPONSE);
  }

  const otpCode = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const codeHash = await hashOtpCode(otpCode);

  const createdOtpId = await withTransaction(async (client) => {
    await client.query(
      `DELETE FROM transfer_otps
       WHERE transfer_id = $1
         AND consumed_at IS NULL`,
      [row.id],
    );
    const ins = await client.query<{ id: string }>(
      `INSERT INTO transfer_otps (transfer_id, code_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')
       RETURNING id`,
      [row.id, codeHash],
    );
    return ins.rows[0]?.id ?? null;
  });

  const message = renderRevealOtpEmail({
    to: parsed.data.email,
    otpCode,
    orgName: row.org_name,
    brandAccentHex: row.brand_accent_hex,
  });

  try {
    await sendEmail(message);
  } catch {
    if (createdOtpId) {
      await query(`DELETE FROM transfer_otps WHERE id = $1`, [createdOtpId]).catch(
        () => undefined,
      );
    }
    return jsonNoStore(
      {
        error: "Unable to send verification code right now. Please try again shortly.",
        code: "EMAIL_TRANSPORT_UNAVAILABLE",
      },
      503,
    );
  }

  return jsonNoStore(UNIFORM_OTP_RESPONSE);
}
