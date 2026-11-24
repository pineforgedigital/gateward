import { getReceiptPublicKeyInfo } from "@/lib/receipts/ed25519";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const info = await getReceiptPublicKeyInfo();
  return jsonNoStore({
    keys: [info],
  });
}
