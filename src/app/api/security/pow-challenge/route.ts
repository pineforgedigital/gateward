import { isValidPowPurpose, issuePowChallenge } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.powChallengeIp);
  if (limited) return limited;

  const url = new URL(request.url);
  const purpose = url.searchParams.get("purpose")?.trim() ?? "";
  if (!isValidPowPurpose(purpose)) {
    return jsonNoStore(
      { error: "Invalid Proof-of-Work challenge purpose." },
      400,
    );
  }

  const issued = await issuePowChallenge(purpose);
  return jsonNoStore(issued);
}
