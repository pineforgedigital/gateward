import type { ParsedTransfersListCommand } from "@/cli/args";

interface ListedTransferItem {
  readonly id: string;
  readonly direction: string;
  readonly delivery_mode: string;
  readonly live_status: string;
  readonly chunk_count: number;
  readonly total_size_bytes: number;
  readonly burn_after_view: boolean;
  readonly max_downloads: number | null;
  readonly download_count: number;
  readonly expires_at: string;
  readonly created_at: string;
}

/**
 * Lists transfers belonging to the authenticated account/API key.
 */
export async function executeTransfersListCommand(
  cmd: ParsedTransfersListCommand,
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

  const params = new URLSearchParams({
    status: cmd.status,
    limit: String(cmd.limit),
  });

  const res = await fetch(`${serverOrigin}/api/transfers?${params.toString()}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(
      `Failed to list transfers (HTTP ${res.status}): ${errBody}`,
    );
  }

  const data = (await res.json()) as { transfers: ListedTransferItem[] };
  if (cmd.json) {
    process.stdout.write(`${JSON.stringify(data)}\n`);
    return 0;
  }

  if (data.transfers.length === 0) {
    process.stdout.write("No matching transfers found.\n");
    return 0;
  }

  for (const item of data.transfers) {
    const budget =
      item.max_downloads !== null
        ? `${item.download_count}/${item.max_downloads}`
        : item.burn_after_view
          ? `${item.download_count}/1`
          : String(item.download_count);
    process.stdout.write(
      `${item.id}  ${item.live_status.padEnd(7)}  ${item.direction.padEnd(15)}  dl=${budget}  size=${item.total_size_bytes}B  expires=${item.expires_at}\n`,
    );
  }

  return 0;
}
