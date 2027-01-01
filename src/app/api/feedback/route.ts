import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { renderBetaFeedbackEmail } from "@/lib/email/templates";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/config";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { recordBetaFeedbackSubmission } from "@/lib/operator/feedback";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const feedbackSchema = z.object({
  category: z.enum(["bug", "feature", "ux", "general"]),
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

  // Honeypot trap: silently accept spam bot submissions without delivering email.
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return jsonNoStore({ ok: true, delivered: true, queued_for_retry: false });
  }

  const session = await getCurrentSession().catch(() => null);
  const replyEmail = parsed.data.reply_email?.trim()
    ? parsed.data.reply_email.trim().toLowerCase()
    : (session?.user.email ?? null);

  const pagePath = sanitizePagePath(parsed.data.page_path);

  await recordBetaFeedbackSubmission({
    category: parsed.data.category,
    rating: parsed.data.rating ?? null,
    message: parsed.data.message,
    replyEmail,
    userId: session?.user.id ?? null,
    planTier: session?.user.planTier ?? null,
    pagePath,
  }).catch(() => null);

  const recipient = process.env.FEEDBACK_TO_EMAIL?.trim() || LEGAL_CONTACT_EMAIL;
  const emailMessage = renderBetaFeedbackEmail({
    to: recipient,
    category: parsed.data.category,
    rating: parsed.data.rating ?? null,
    message: parsed.data.message,
    replyEmail,
    accountUserId: session?.user.id ?? null,
    accountPlanTier: session?.user.planTier ?? null,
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
