import { parseCliArgs } from "@/cli/args";
import { executeAuditVerifyCommand } from "@/cli/commands/audit-verify";
import { executeBurnCommand } from "@/cli/commands/burn";
import { executeCompletionCommand } from "@/cli/commands/completion";
import { executeDropboxUploadCommand } from "@/cli/commands/dropbox-upload";
import { executeReceiptVerifyCommand } from "@/cli/commands/receipt-verify";
import { executeReceiveCommand } from "@/cli/commands/receive";
import { executeSendCommand } from "@/cli/commands/send";
import { executeTransfersListCommand } from "@/cli/commands/transfers-list";
import { executeVersionCommand } from "@/cli/commands/version";

const HELP_TEXT = `Gateward Zero-Knowledge CLI

Usage:
  gateward send [files_or_dirs...] [options]
    --burn, --burn-after-view  Burn After Viewing (1 reveal max)
    --max-downloads <1..25>    Exact download budget before auto-burn
    --available-at <iso>       Embargo release until ISO-8601 timestamp (< expires_at)
    --pin <pin>                Protect transfer with 2FA PIN split-key KDF
    --ttl <duration>           Lifetime (1h..30d, subject to plan/policy cap; default 24h)
    --api-key <key>            Developer API key (or GATEWARD_API_KEY env var)
    --server <url>             Server origin (or GATEWARD_URL / GATEWARD_SERVER_URL)
    --stdin                    Force reading UTF-8 secret from stdin
    --json                     Print structured JSON result

  gateward receive <url> [options]
    --pin <pin>                Unlock a PIN-protected transfer
    --out <dir>                Output directory (defaults to current directory)
    --stdout                   Stream decrypted bytes directly to stdout

  gateward dropbox upload <url> <files_or_dirs...> [options]
    --intake key=value         Encrypted intake field response (repeatable)
    --json                     Print structured JSON result

  gateward transfers list [options]
    --status <filter>          all | active | burned | expired (default all)
    --limit <1..100>           Maximum transfers to return (default 50)
    --api-key <key>            Developer API key (or GATEWARD_API_KEY env var)
    --server <url>             Server origin (or GATEWARD_URL / GATEWARD_SERVER_URL)
    --json                     Print structured JSON result

  gateward burn <transfer-uuid> [options]
    --api-key <key>            Developer API key (or GATEWARD_API_KEY env var)
    --server <url>             Server origin (or GATEWARD_URL / GATEWARD_SERVER_URL)
    --json                     Print structured JSON result

  gateward audit verify <file.json> [--json]
    Offline SHA-256 hash-chain verifier for Gateward audit logs

  gateward receipt verify <file.json> [--pubkey <b64url>] [--json]
    Offline Ed25519 signature verifier for Gateward shredding receipts

  gateward completion <bash|zsh|powershell|fish>
    Print shell completion script for your shell

  gateward version [--json]
    Print CLI version and docs/PROTOCOL.md compatibility matrix
`;

/**
 * Main entrypoint for `bin/gateward.mjs`. Uses stdout/stderr directly (zero console.*).
 */
export async function runCli(argv: readonly string[]): Promise<void> {
  try {
    const cmd = parseCliArgs(argv);
    if (cmd.kind === "help") {
      process.stdout.write(HELP_TEXT);
      process.exitCode = 0;
      return;
    }

    if (cmd.kind === "send") {
      process.exitCode = await executeSendCommand(cmd);
      return;
    }

    if (cmd.kind === "receive") {
      process.exitCode = await executeReceiveCommand(cmd);
      return;
    }

    if (cmd.kind === "audit_verify") {
      process.exitCode = await executeAuditVerifyCommand(cmd);
      return;
    }

    if (cmd.kind === "receipt_verify") {
      process.exitCode = await executeReceiptVerifyCommand(cmd);
      return;
    }

    if (cmd.kind === "dropbox_upload") {
      process.exitCode = await executeDropboxUploadCommand(cmd);
      return;
    }

    if (cmd.kind === "transfers_list") {
      process.exitCode = await executeTransfersListCommand(cmd);
      return;
    }

    if (cmd.kind === "burn") {
      process.exitCode = await executeBurnCommand(cmd);
      return;
    }

    if (cmd.kind === "completion") {
      executeCompletionCommand(cmd);
      process.exitCode = 0;
      return;
    }

    if (cmd.kind === "version") {
      executeVersionCommand(cmd);
      process.exitCode = 0;
      return;
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected Gateward CLI error.";
    process.stderr.write(`Error: ${message}\n`);
    process.exitCode = 1;
  }
}
