import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { renderBetaFeedbackEmail } from "@/lib/email/templates";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/config";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { recordBetaFeedbackSubmission } from "@/lib/operator/feedback";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const feedbackSchema = z.object({
  category: z.enum(["bug", "feature", "ux", "general", "early_access"]),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  message: z
    .string()
    .trim()
    .min(10, "Please share at least 10 characters of feedback.")
    .max(2000, "Feedback must be 2,000 characters or fewer."),
  reply_email: z
    .union([
      z.literal(""),
      z.string().trim().email("Please enter a valid email address.").max(254),
    ])
    .optional(),
  page_path: z.string().trim().max(120).optional(),
  website: z.string().max(200).optional(),
});

const SAFE_FEEDBACK_PATH_RE = /^\/[a-zA-Z0-9/_-]*$/;

function sanitizePagePath(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  const stripped = trimmed.split(/[?#]/, 1)[0] ?? "";
  if (!stripped || !SAFE_FEEDBACK_PATH_RE.test(stripped)) return null;
  return stripped.slice(0, 120);
}

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  if (await isIpHashBlocked(clientIpHash)) {
    return jsonNoStore(
      { error: "Access denied from this network address." },
      403,
    );
  }

  const powFailure = await enforcePow(request, "abuse_report");
  if (powFailure) return powFailure;

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.betaFeedback);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = feedbackSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Please review your feedback input.",
      },
      400,
    );
  }

  const { effective: settings } =
    await getEffectiveSystemSettingsForRequest(request);
  if (parsed.data.category === "early_access") {
    if (!settings.earlyAccessRequestsEnabled) {
      return jsonNoStore(
        {
          error:
            "Early access requests are currently closed. Please reach out via our Contact page.",
          code: "EARLY_ACCESS_DISABLED",
        },
        503,
      );
    }
  } else if (!settings.betaFeedbackEnabled) {
    return jsonNoStore(
      {
        error:
          "Beta feedback submissions are currently paused. Please use our Contact page if you need help.",
        code: "BETA_FEEDBACK_DISABLED",
      },
      503,
    );
  }

  // Honeypot trap: silently accept spam bot submissions without delivering email.
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return jsonNoStore({ ok: true, delivered: true, queued_for_retry: false });
  }

  const session = await getCurrentSession().catch(() => null);
  const replyEmail = parsed.data.reply_email?.trim()
    ? parsed.data.reply_email.trim().toLowerCase()
    : (session?.user.email ?? null);

  let resolvedUserId: string | null = session?.user.id ?? null;
  let resolvedPlanTier: string | null = session?.user.planTier ?? null;
  if (!resolvedUserId && replyEmail) {
    const matched = await query<{
      id: string;
      plan_tier: string;
      plan_override_tier: string | null;
      plan_override_expires_at: Date | null;
    }>(
      `SELECT id, plan_tier, plan_override_tier, plan_override_expires_at
       FROM users
       WHERE LOWER(email) = $1
       LIMIT 1`,
      [replyEmail],
    ).catch(() => null);
    const matchedRow = matched?.rows[0];
    if (matchedRow) {
      resolvedUserId = matchedRow.id;
      resolvedPlanTier = resolveEffectivePlanTier(
        matchedRow.plan_tier,
        matchedRow.plan_override_tier,
        matchedRow.plan_override_expires_at,
      );
    }
  }

  const pagePath = sanitizePagePath(parsed.data.page_path);

  await recordBetaFeedbackSubmission({
    category: parsed.data.category,
    rating: parsed.data.rating ?? null,
    message: parsed.data.message,
    replyEmail,
    userId: resolvedUserId,
    planTier: resolvedPlanTier,
    pagePath,
  }).catch(() => null);

  const recipient = process.env.FEEDBACK_TO_EMAIL?.trim() || LEGAL_CONTACT_EMAIL;
  const emailMessage = renderBetaFeedbackEmail({
    to: recipient,
    category: parsed.data.category,
    rating: parsed.data.rating ?? null,
    message: parsed.data.message,
    replyEmail,
    accountUserId: resolvedUserId,
    accountPlanTier: resolvedPlanTier,
    pagePath,
    submittedAtIso: new Date().toISOString(),
  });

  try {
    const outcome = await sendEmailWithRetryFallback(emailMessage);
    return jsonNoStore({
      ok: true,
      delivered: outcome.delivered,
      queued_for_retry: outcome.queuedForRetry,
    });
  } catch {
    return jsonNoStore(
      { error: "Unable to submit feedback right now. Please try again shortly." },
      502,
    );
  }
}
