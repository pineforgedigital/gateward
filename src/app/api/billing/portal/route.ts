import { getCurrentSession } from "@/lib/auth/session";
import { getBillingProvider } from "@/lib/billing/provider";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  const provider = getBillingProvider();
  if (!provider.createPortalSession) {
    return jsonNoStore(
      {
        error:
          "Billing portal is unavailable while the local billing simulator is active.",
      },
      400,
    );
  }

  try {
    const { portalUrl } = await provider.createPortalSession(session.user.id);
    return jsonNoStore({
      portal_url: portalUrl,
      provider: provider.providerName,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Unable to open Stripe Billing Portal.";
    const status = message.includes("No active Stripe customer") ? 400 : 502;
    return jsonNoStore({ error: message }, status);
  }
}
