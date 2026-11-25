import { readFile } from "node:fs/promises";
import type { ParsedReceiptVerifyCommand } from "@/cli/args";
import { verifySignedReceipt } from "@/lib/receipts/verify";

/**
 * Verifies an Ed25519 signed Gateward shredding receipt JSON file strictly offline.
 */
export async function executeReceiptVerifyCommand(
  cmd: ParsedReceiptVerifyCommand,
): Promise<number> {
  const raw = await readFile(cmd.filePath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  const result = await verifySignedReceipt(parsed, cmd.publicKey);

  if (cmd.json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else if (result.valid) {
    const targetLabel = result.roomId
      ? `room=${result.roomId}`
      : `transfer=${result.transferId ?? "?"}`;
    process.stdout.write(
      `VALID Ed25519 receipt: ${targetLabel} key_id=${result.keyId ?? "?"}\n`,
    );
  } else {
    process.stderr.write(
      `INVALID receipt: ${result.reason ?? "Ed25519 verification failed."}\n`,
    );
  }

  return result.valid ? 0 : 1;
}
