import { getCurrentSession } from "@/lib/auth/session";
import { hasAcceptedContactPair } from "@/lib/contacts/queries";
import { contactDropInitSchema } from "@/lib/contacts/validation";
import { withTransaction } from "@/lib/db";
import { checkTransferInitEntitlement, planUpgradeRequiredResponse } from "@/lib/entitlements/enforce";
import { enforceWorkspaceWritesOpen } from "@/lib/operator/auth";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { classifyAccountMaturityBand } from "@/lib/sentinel/baselines";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { checkGlobalManagedStorageQuota } from "@/lib/storage/global-quota";
import { createPresignedPutUrls } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

class ContactDropQuotaError extends Error {
  constructor(readonly response: Response) {
    super("GLOBAL_STORAGE_CAP_REACHED");
  }
}

interface InitContactDropRow {
  id: string;
  expires_at: Date;
}

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }
  const writesPaused = await enforceWorkspaceWritesOpen(request);
  if (writesPaused) {
    return writesPaused;
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.transferInit,
  );
  if (limited) return limited;

  const clientIpHash = hashClientIp(request);
  const actorCtx = {
    userId: session.user.id,
    email: session.user.email,
    emailVerifiedAt: session.user.emailVerifiedAt,
  };
  const containmentHit = await checkActiveSentinelContainment({
    targetType: "user",
    targetId: session.user.id,
    actions: ["link_creation_pause", "upload_cooldown"],
    actor: actorCtx,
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

  const parsed = contactDropInitSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid contact drop initialization parameters.",
      },
      400,
    );
  }

  const {
    recipient_id,
    chunk_count,
    total_size_bytes,
    ttl_seconds,
    burn_after_view,
  } = parsed.data;

  if (recipient_id === session.user.id) {
    return jsonNoStore(
      { error: "Cannot send a contact drop to yourself." },
      403,
    );
  }

  const isAccepted = await hasAcceptedContactPair(session.user.id, recipient_id);
  if (!isAccepted) {
    return jsonNoStore(
      { error: "Direct drops require an accepted contact pairing." },
      403,
    );
  }

  let created: InitContactDropRow | null = null;
  try {
    created = await withTransaction(async (client) => {
      const stillAccepted = await hasAcceptedContactPair(
        session.user.id,
        recipient_id,
        client,
      );
      if (!stillAccepted) {
        return null;
      }

      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('gateward:user-quota:' || $1, 0))`,
        [session.user.id],
      );
      const activeRes = await client.query<{ count: number }>(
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
        burnAfterView: burn_after_view,
        currentActiveTransfers: activeRes.rows[0]?.count ?? 0,
      });
      if (violation) {
        void emitSentinelSignal({
          signalType: "quota.exceeded",
          severity: "low",
          routeKey: "POST /api/transfers/contact-drop/init",
          statusCode: 403,
          ruleKey: "quota.storage_burst",
          actor: actorCtx,
          ipHash: clientIpHash,
          targetType: "user",
          targetId: session.user.id,
          byteCount: total_size_bytes,
          planTier: session.user.planTier,
          maturityBand: classifyAccountMaturityBand(
            new Date(session.user.createdAt),
          ),
          metadata: { reason: violation.code },
        }).catch(() => undefined);
        throw new ContactDropQuotaError(planUpgradeRequiredResponse(violation));
      }

      const globalStorageCheck = await checkGlobalManagedStorageQuota({
        additionalBytes: total_size_bytes,
        storageOrgId: null,
        routeKey: "POST /api/transfers/contact-drop/init",
        client,
      });
      if (!globalStorageCheck.allowed) {
        throw new ContactDropQuotaError(globalStorageCheck.response);
      }

      const inserted = await client.query<InitContactDropRow>(
        `INSERT INTO transfers (
           sender_id,
           recipient_id,
           dropbox_id,
           direction,
           encrypted_metadata,
           chunk_count,
           total_size_bytes,
           burn_after_view,
           max_downloads,
           status,
           expires_at
         )
         VALUES (
           $1,
           $2,
           NULL,
           'contact_drop',
           $3,
           $4,
           $5,
           $6,
           $7,
           'pending',
           NOW() + make_interval(secs => $8)
         )
         RETURNING id, expires_at`,
        [
          session.user.id,
          recipient_id,
          Buffer.alloc(0),
          chunk_count,
          total_size_bytes,
          burn_after_view,
          burn_after_view ? 1 : null,
          ttl_seconds,
        ],
      );

      return inserted.rows[0] ?? null;
    });
  } catch (err) {
    if (err instanceof ContactDropQuotaError) {
      return err.response;
    }
    throw err;
  }

  if (!created) {
    return jsonNoStore(
      { error: "Direct drops require an accepted contact pairing." },
      403,
    );
  }

  const uploadUrls = await createPresignedPutUrls(
    created.id,
    chunk_count,
    total_size_bytes,
  );

  void emitSentinelSignal({
    signalType: "transfer.created",
    severity: "info",
    routeKey: "POST /api/transfers/contact-drop/init",
    statusCode: 201,
    ruleKey: "transfer.velocity_spike",
    actor: actorCtx,
    ipHash: clientIpHash,
    targetType: "user",
    targetId: session.user.id,
    byteCount: total_size_bytes,
    planTier: session.user.planTier,
    maturityBand: classifyAccountMaturityBand(
      new Date(session.user.createdAt),
    ),
    metadata: {
      chunk_count,
      delivery_mode: "contact_drop",
      plan_tier: session.user.planTier,
    },
  }).catch(() => undefined);

  return jsonNoStore(
    {
      transfer_uuid: created.id,
      expires_at: created.expires_at.toISOString(),
      upload_urls: uploadUrls,
    },
    201,
  );
}
