import { isRequestFromVerifiedOperator } from "@/lib/operator/auth";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  isValidPowPurpose,
  issuePowChallenge,
  resolvePowDifficultyBits,
} from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  resolveSteppedUpPowDifficulty,
} from "@/lib/sentinel/runtime";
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

  const baseDifficulty = resolvePowDifficultyBits();
  let effectiveDifficulty = baseDifficulty;
  if (baseDifficulty > 0 && !(await isRequestFromVerifiedOperator(request))) {
    const stepUpHit = await checkActiveSentinelContainment({
      targetType: "ip_hash",
      targetId: hashClientIp(request),
      actions: ["pow_step_up"],
    });
    effectiveDifficulty = resolveSteppedUpPowDifficulty(
      baseDifficulty,
      stepUpHit,
    );
  }

  const issued = await issuePowChallenge(purpose, {
    difficultyBits: effectiveDifficulty,
  });
  return jsonNoStore(issued);
}
