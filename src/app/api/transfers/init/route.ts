import { randomUUID } from "node:crypto";
import { resolveAuthContext } from "@/lib/auth/context";
import { hashAuthVerifier } from "@/lib/auth/password";
import { decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import {
  checkTransferInitEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import {
  evaluateTransferAgainstPolicy,
  loadEffectiveTransferPolicyForUser,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { validateMatterAttachment } from "@/lib/matters/server";
import { validateReminderConfig } from "@/lib/reminders";
import { hashRecipientEmail } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  createPresignedPutUrls,
  getEnabledByosOrgId,
} from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  initTransferSchema,
  normalizeDownloadBudget,
  validateAvailableAtWindow,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface InitRow {
  id: string;
  expires_at: Date;
  available_at: Date | null;
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.transferInit,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = initTransferSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: "Invalid transfer initialization parameters.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const {
    chunk_count,
    total_size_bytes,
    ttl_seconds,
    burn_after_view,
    max_downloads,
    available_at,
    pin_salt,
    pin_auth_verifier,
    delivery_mode,
    server_key_share,
    recipient_email,
    organization_id,
    matter_id = null,
    require_attestation = false,
    reminder_email = null,
    reminder_offset_hours = null,
  } = parsed.data;

  const { burnAfterView: effectiveBurnAfterView, maxDownloads: effectiveMaxDownloads } =
    normalizeDownloadBudget(burn_after_view, max_downloads);

  const reminderConfig = validateReminderConfig({
    reminderEmail: reminder_email,
    reminderOffsetHours: reminder_offset_hours,
    ttlSeconds: ttl_seconds,
  });
  if (!reminderConfig.ok) {
    return jsonNoStore(
      {
        error: reminderConfig.error,
        code: "INVALID_REMINDER_CONFIG",
      },
      400,
    );
  }

  const availableCheck = validateAvailableAtWindow(available_at, ttl_seconds);
  if (!availableCheck.ok) {
    return jsonNoStore(
      {
        error: availableCheck.error,
        code: "INVALID_AVAILABLE_AT",
      },
      400,
    );
  }
  const effectiveAvailableAt = availableCheck.availableAt;

  const targetOrgId = organization_id ?? session.apiKeyOrganizationId ?? null;
  if (targetOrgId) {
    const memberCheck = await query<{ id: string }>(
      `SELECT id
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
         AND status = 'active'
       LIMIT 1`,
      [targetOrgId, session.user.id],
    );
    if (memberCheck.rows.length === 0) {
      return jsonNoStore(
        { error: "Active organization membership is required for org transfers." },
        403,
      );
    }
  }

  let resolvedMatterId: string | null = null;
  if (matter_id) {
    const matterCheck = await validateMatterAttachment({
      matterId: matter_id,
      userId: session.user.id,
      targetOrgId,
    });
    if (!matterCheck.ok) {
      return jsonNoStore({ error: matterCheck.error }, matterCheck.status);
    }
    resolvedMatterId = matterCheck.matter.id;
  }

  const effectivePolicy = await loadEffectiveTransferPolicyForUser(
    session.user.id,
    targetOrgId,
  );
  const policyCheck = evaluateTransferAgainstPolicy(effectivePolicy, {
    hasPin: Boolean(pin_salt && pin_auth_verifier),
    deliveryMode: delivery_mode,
    burnAfterView: effectiveBurnAfterView,
    maxDownloads: effectiveMaxDownloads,
    ttlSeconds: ttl_seconds,
    recipientEmail: recipient_email ?? null,
  });
  if (!policyCheck.ok) {
    return policyViolationResponse(policyCheck.violation);
  }

  const activeRes = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM transfers
     WHERE sender_id = $1
       AND status IN ('pending', 'active')
       AND expires_at > NOW()`,
    [session.user.id],
  );
  const violation = checkTransferInitEntitlement(session.user.planTier, {
    totalSizeBytes: total_size_bytes,
    ttlSeconds: ttl_seconds,
    burnAfterView: effectiveBurnAfterView,
    currentActiveTransfers: activeRes.rows[0]?.count ?? 0,
  });
  if (violation) {
    return planUpgradeRequiredResponse(violation);
  }

  const transferId = randomUUID();
  const pinSaltBuffer = pin_salt
    ? Buffer.from(decodeBase64Url(pin_salt))
    : null;
  const pinVerifierHash = pin_auth_verifier
    ? await hashAuthVerifier(pin_auth_verifier)
    : null;

  const serverKeyShareBuffer =
    delivery_mode === "split_key_email" && server_key_share
      ? Buffer.from(decodeBase64Url(server_key_share))
      : null;
  const recipientEmailHash =
    delivery_mode === "split_key_email" && recipient_email
      ? hashRecipientEmail(recipient_email, transferId)
      : null;

  const storageOrgId = await getEnabledByosOrgId(targetOrgId);

  const created = await withTransaction(async (client) => {
    const result = await client.query<InitRow>(
      `INSERT INTO transfers (
         id,
         sender_id,
         direction,
         encrypted_metadata,
         chunk_count,
         total_size_bytes,
         burn_after_view,
         max_downloads,
         available_at,
         storage_org_id,
         matter_id,
         pin_salt,
         pin_verifier_hash,
         delivery_mode,
         server_key_share,
         recipient_email_hash,
         require_attestation,
         reminder_email,
         reminder_offset_hours,
         status,
         expires_at
       )
       VALUES (
         $1,
         $2,
         'outbound_link',
         $3,
         $4,
         $5,
         $6,
         $7,
         $8,
         $9,
         $10,
         $11,
         $12,
         $13,
         $14,
         $15,
         $16,
         $17,
         $18,
         'pending',
         NOW() + make_interval(secs => $19)
       )
       RETURNING id, expires_at, available_at`,
      [
        transferId,
        session.user.id,
        Buffer.alloc(0),
        chunk_count,
        total_size_bytes,
        effectiveBurnAfterView,
        effectiveMaxDownloads,
        effectiveAvailableAt,
        storageOrgId,
        resolvedMatterId,
        pinSaltBuffer,
        pinVerifierHash,
        delivery_mode,
        serverKeyShareBuffer,
        recipientEmailHash,
        require_attestation,
        reminderConfig.email,
        reminderConfig.offsetHours,
        ttl_seconds,
      ],
    );
    return result.rows[0];
  });

  if (!created) {
    return jsonNoStore({ error: "Failed to initialize transfer." }, 500);
  }

  const uploadUrls = await createPresignedPutUrls(
    created.id,
    chunk_count,
    storageOrgId,
  );

  return jsonNoStore(
    {
      transfer_uuid: created.id,
      expires_at: created.expires_at.toISOString(),
      max_downloads: effectiveMaxDownloads,
      available_at: created.available_at
        ? created.available_at.toISOString()
        : null,
      upload_urls: uploadUrls,
    },
    201,
  );
}
