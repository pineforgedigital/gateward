import { headers } from "next/headers";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { buildLlmsFullTxt } from "@/lib/seo/llms";
import { resolveCanonicalOrigin } from "@/lib/seo/origin";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const hdrs = await headers();
  if (hdrs.get(CUSTOM_ORG_ID_HEADER)) {
    return new Response("Not found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    });
  }

  return new Response(buildLlmsFullTxt(resolveCanonicalOrigin()), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
