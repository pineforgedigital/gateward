import { getPublishedReceiptPublicKeys } from "@/lib/receipts/ed25519";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const keys = await getPublishedReceiptPublicKeys();
  return jsonNoStore({
    keys,
  });
}
