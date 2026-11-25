import type { ParsedBurnCommand } from "@/cli/args";

interface BurnResponseBody {
  readonly transfer_uuid: string;
  readonly status: string;
  readonly purged: boolean;
  readonly storage_purged_at: string;
}

/**
 * Immediately revokes a transfer and shreds its stored ciphertext chunks.
 */
export async function executeBurnCommand(
  cmd: ParsedBurnCommand,
): Promise<number> {
  const apiKey =
    cmd.apiKey || process.env.GATEWARD_API_KEY?.trim() || "";
  if (!apiKey) {
    throw new Error(
      "API key is required. Pass --api-key <gw_live_...> or set GATEWARD_API_KEY.",
    );
  }

  const serverOrigin = (
    cmd.serverUrl ||
    process.env.GATEWARD_SERVER_URL?.trim() ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");

  const res = await fetch(`${serverOrigin}/api/transfers/${cmd.transferId}/burn`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Transfer burn failed (HTTP ${res.status}): ${errBody}`);
  }

  const data = (await res.json()) as BurnResponseBody;
  if (cmd.json) {
    process.stdout.write(`${JSON.stringify(data)}\n`);
  } else {
    process.stdout.write(
      `Burned ${data.transfer_uuid} (status=${data.status}, purged=${data.purged}, purged_at=${data.storage_purged_at})\n`,
    );
  }
  return 0;
}
