import { resolveAuthContext } from "@/lib/auth/context";
import { hashClientIp } from "@/lib/security/ip-hash";
import { executeManualTransferBurn } from "@/lib/transfers/burn-service";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  const result = await executeManualTransferBurn({
    transferId: id,
    auth: authResult.auth,
    ipHash: hashClientIp(request),
  });

  if (!result.ok) {
    if (result.mfaResponse) {
      return result.mfaResponse;
    }
    return jsonNoStore({ error: result.error }, result.status);
  }

  return jsonNoStore({
    transfer_uuid: result.transferUuid,
    status: result.status,
    purged: result.purged,
    storage_purged_at: result.storagePurgedAt,
  });
}
