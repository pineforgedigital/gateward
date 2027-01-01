import { createHmac } from "node:crypto";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { loginSaltSchema } from "@/lib/auth/validation";
import { resolveIpHashPepper } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

function synthesizeFakeSalt(email: string): Uint8Array {
  const secret = resolveIpHashPepper();
  const digest = createHmac("sha256", secret)
    .update(`fake-salt:${email}`, "utf8")
    .digest();
  return new Uint8Array(digest.subarray(0, 16));
}

export async function POST(request: Request): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = loginSaltSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ error: "Enter a valid email address." }, 400);
  }

  const { email } = parsed.data;
  const result = await query<{ kdf_salt: Buffer | null }>(
    `SELECT kdf_salt FROM users WHERE email = $1 LIMIT 1`,
    [email],
  );

  const realSalt = result.rows[0]?.kdf_salt;
  const saltBytes =
    realSalt && realSalt.byteLength === 16
      ? new Uint8Array(realSalt)
      : synthesizeFakeSalt(email);

  return jsonNoStore({
    kdf_salt: encodeBase64Url(saltBytes),
  });
}
