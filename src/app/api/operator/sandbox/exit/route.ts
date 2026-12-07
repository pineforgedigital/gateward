import { NextResponse } from "next/server";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  clearOperatorSandboxCookie,
  deleteOperatorSandbox,
} from "@/lib/operator/sandbox";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(
    request,
    process.env,
    undefined,
    { requireUnlock: false },
  );
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  await deleteOperatorSandbox({
    session: auth.session,
    ipHash: hashClientIp(request),
  });

  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("application/json")) {
    const response = jsonNoStore({ ok: true });
    clearOperatorSandboxCookie(response);
    return response;
  }

  const response = NextResponse.redirect(
    new URL("/operator/sandbox", request.url),
    303,
  );
  response.headers.set("Cache-Control", "no-store");
  clearOperatorSandboxCookie(response);
  return response;
}
