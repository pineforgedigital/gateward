import { resolveAuthContext } from "@/lib/auth/context";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { executeManualTransferBurn } from "@/lib/transfers/burn-service";
import { jsonNoStore } from "@/lib/transfers/responses";
import { bulkBurnTransfersSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.transferBulkBurn,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = bulkBurnTransfersSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid bulk burn request.",
      },
      400,
    );
  }

  const ipHash = hashClientIp(request);
  const burnedIds: string[] = [];
  const skippedIds: string[] = [];

  for (const transferId of parsed.data.transfer_ids) {
    const result = await executeManualTransferBurn({
      transferId,
      auth: session,
      ipHash,
    });
    if (result.ok) {
      burnedIds.push(result.transferUuid);
    } else {
      skippedIds.push(transferId);
    }
  }

  return jsonNoStore({
    ok: true,
    burned_ids: burnedIds,
    skipped_ids: skippedIds,
  });
}
