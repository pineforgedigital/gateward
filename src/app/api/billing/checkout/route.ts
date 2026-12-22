import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import {
  BillingNotConfiguredError,
  getBillingProvider,
  isDevBillingSimulatorEnabled,
} from "@/lib/billing/provider";
import { BillingActionError } from "@/lib/billing/stripe";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const checkoutSchema = z.object({
  tier: z.enum(["pro", "team"]),
  interval: z.enum(["monthly", "annual"]).default("monthly"),
  extra_seats: z.number().int().min(0).max(250).default(0),
});

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = checkoutSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid checkout tier or billing interval.",
      },
      400,
    );
  }

  const provider = getBillingProvider();
  if (provider.isDevSimulator && !isDevBillingSimulatorEnabled()) {
    return jsonNoStore(
      {
        error: "Billing provider is not configured in this environment.",
        code: "BILLING_NOT_CONFIGURED",
      },
      503,
    );
  }
  try {
    const result = await provider.createCheckoutSession(
      session.user.id,
      parsed.data.tier,
      parsed.data.interval,
      parsed.data.extra_seats,
    );
    return jsonNoStore({
      mode: result.mode,
      checkout_url: result.checkoutUrl,
      provider: provider.providerName,
    });
  } catch (err) {
    if (err instanceof BillingActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    if (err instanceof BillingNotConfiguredError) {
      return jsonNoStore({ error: err.message, code: err.code }, 503);
    }
    return jsonNoStore(
      { error: "Unable to create billing checkout session." },
      502,
    );
  }
}
