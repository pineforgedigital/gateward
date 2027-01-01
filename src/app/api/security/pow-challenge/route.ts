import { resolveOperatorRequestContext } from "@/lib/operator/auth";
import {
  getSystemSettings,
  mergeSettingsWithSandbox,
} from "@/lib/operator/settings";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  isValidPowPurpose,
  issuePowChallenge,
  MAX_POW_DIFFICULTY_BITS,
  resolvePowDifficultyBits,
  STRICT_POW_DIFFICULTY_BONUS,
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
  if (baseDifficulty > 0) {
    const opCtx = await resolveOperatorRequestContext(request);
    const bypassForOperator = opCtx.isVerifiedOperator && !opCtx.sandbox;
    if (!bypassForOperator) {
      const stepUpHit = await checkActiveSentinelContainment({
        targetType: "ip_hash",
        targetId: hashClientIp(request),
        actions: ["pow_step_up"],
      });
      const liveSettings = await getSystemSettings();
      const effectiveSettings = opCtx.sandbox
        ? mergeSettingsWithSandbox(liveSettings, opCtx.sandbox.draftSettings)
        : liveSettings;
      const steppedDifficulty = resolveSteppedUpPowDifficulty(
        baseDifficulty,
        stepUpHit,
      );
      const strictBonus = effectiveSettings.powStrictMode
        ? STRICT_POW_DIFFICULTY_BONUS
        : 0;
      effectiveDifficulty = Math.min(
        20,
        MAX_POW_DIFFICULTY_BITS,
        steppedDifficulty + strictBonus,
      );
    }
  }

  const issued = await issuePowChallenge(purpose, {
    difficultyBits: effectiveDifficulty,
  });
  return jsonNoStore(issued);
}
