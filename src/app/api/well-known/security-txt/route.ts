import { LEGAL_SECURITY_EMAIL } from "@/lib/legal/config";
import { resolveCanonicalOrigin } from "@/lib/seo/origin";
import { textNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const SECURITY_TXT_VALIDITY_DAYS = 180;

export async function GET(): Promise<Response> {
  const origin = resolveCanonicalOrigin();
  const expiresAt = new Date(
    Date.now() + SECURITY_TXT_VALIDITY_DAYS * 86_400_000,
  ).toISOString();

  const body = [
    `Contact: mailto:${LEGAL_SECURITY_EMAIL}`,
    `Expires: ${expiresAt}`,
    "Preferred-Languages: en",
    `Canonical: ${origin}/.well-known/security.txt`,
    `Policy: ${origin}/security`,
    "",
  ].join("\n");

  return textNoStore(body, 200, "text/plain; charset=utf-8");
}
