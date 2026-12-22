import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { passkeyLoginOptionsSchema } from "@/lib/auth/validation";
import {
  createWebAuthnChallenge,
  getWebAuthnConfig,
} from "@/lib/auth/webauthn";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  if (await isIpHashBlocked(clientIpHash)) {
    return jsonNoStore(
      { error: "Access denied from this network address." },
      403,
    );
  }

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  let rawBody: unknown = {};
  const text = await request.text();
  if (text.trim().length > 0) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
  }

  const parsed = passkeyLoginOptionsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ error: "Invalid passkey login request." }, 400);
  }

  // Always use discoverable credentials on unauthenticated login to avoid enumerating
  // registered emails or disclosing account WebAuthn credential IDs/transports.
  const config = getWebAuthnConfig();
  const options = await generateAuthenticationOptions({
    rpID: config.rpID,
    userVerification: "preferred",
  });

  const challengeId = await createWebAuthnChallenge(
    "login",
    options.challenge,
    null,
  );

  return jsonNoStore({
    challenge_id: challengeId,
    options,
  });
}
