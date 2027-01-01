import {
  COMPLETION_SHELLS,
  type CompletionShell,
  type ParsedCompletionCommand,
} from "@/cli/commands/completion";
import type { ParsedVersionCommand } from "@/cli/commands/version";

export const CLI_DEFAULT_TTL_SECONDS = 86_400;
export const CLI_MIN_TTL_SECONDS = 3_600;
export const CLI_MAX_TTL_SECONDS = 2_592_000;

export interface ParsedSendCommand {
  readonly kind: "send";
  readonly files: readonly string[];
  readonly burn: boolean;
  readonly maxDownloads: number | null;
  readonly availableAt: string | null;
  readonly pin: string | null;
  readonly ttlSeconds: number;
  readonly apiKey: string | null;
  readonly serverUrl: string | null;
  readonly json: boolean;
  readonly stdin: boolean;
}

export interface ParsedReceiveCommand {
  readonly kind: "receive";
  readonly url: string;
  readonly pin: string | null;
  readonly outDir: string | null;
  readonly stdout: boolean;
}

export interface ParsedAuditVerifyCommand {
  readonly kind: "audit_verify";
  readonly filePath: string;
  readonly json: boolean;
}

export interface ParsedReceiptVerifyCommand {
  readonly kind: "receipt_verify";
  readonly filePath: string;
  readonly publicKey: string | null;
  readonly json: boolean;
}

export interface ParsedDropboxUploadCommand {
  readonly kind: "dropbox_upload";
  readonly url: string;
  readonly files: readonly string[];
  readonly intake: Readonly<Record<string, string>>;
  readonly json: boolean;
}

export interface ParsedTransfersListCommand {
  readonly kind: "transfers_list";
  readonly status: "all" | "active" | "burned" | "expired";
  readonly limit: number;
  readonly apiKey: string | null;
  readonly serverUrl: string | null;
  readonly json: boolean;
}

export interface ParsedBurnCommand {
  readonly kind: "burn";
  readonly transferId: string;
  readonly apiKey: string | null;
  readonly serverUrl: string | null;
  readonly json: boolean;
}

export interface ParsedHelpCommand {
  readonly kind: "help";
}

export type ParsedCliCommand =
  | ParsedSendCommand
  | ParsedReceiveCommand
  | ParsedAuditVerifyCommand
  | ParsedReceiptVerifyCommand
  | ParsedDropboxUploadCommand
  | ParsedTransfersListCommand
  | ParsedBurnCommand
  | ParsedCompletionCommand
  | ParsedVersionCommand
  | ParsedHelpCommand;

function assertSafeCliOrigin(urlObj: URL, label: string): void {
  if (urlObj.protocol === "https:") {
    return;
  }
  const host = urlObj.hostname.toLowerCase();
  const isLoopback =
    host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  if (urlObj.protocol === "http:" && isLoopback) {
    return;
  }
  throw new Error(
    `${label} must use https:// (plain http:// is allowed only for localhost/127.0.0.1).`,
  );
}

/**
 * Resolves the Gateward server origin from CLI flag, GATEWARD_URL, or GATEWARD_SERVER_URL.
 */
export function resolveCliServerOrigin(flagValue: string | null): string {
  const raw = (
    flagValue ||
    process.env.GATEWARD_URL?.trim() ||
    process.env.GATEWARD_SERVER_URL?.trim() ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid Gateward server URL: "${raw}".`);
  }
  assertSafeCliOrigin(parsed, "Server URL");
  return parsed.origin;
}

export interface ParsedMagicLink {
  readonly origin: string;
  readonly transferUuid: string;
  readonly fragmentKey: string;
}

export interface ParsedDropboxPublicUrl {
  readonly origin: string;
  readonly dropboxId: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Parses a TTL string (`3600`, `1h`, `24h`, `7d`) into bounded seconds.
 */
export function parseTtlSeconds(raw: string): number {
  const trimmed = raw.trim().toLowerCase();
  const match = /^(\d+)([smhd])?$/.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid TTL "${raw}". Use seconds or a suffix like 1h, 24h, or 7d.`,
    );
  }
  const amount = Number.parseInt(match[1]!, 10);
  const unit = match[2] ?? "s";
  const multiplier =
    unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86_400;
  const seconds = amount * multiplier;
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < CLI_MIN_TTL_SECONDS ||
    seconds > CLI_MAX_TTL_SECONDS
  ) {
    throw new Error(
      `TTL must be between ${CLI_MIN_TTL_SECONDS}s (1h) and ${CLI_MAX_TTL_SECONDS}s (30d).`,
    );
  }
  return seconds;
}

/**
 * Splits a Gateward `#fragment` magic URL strictly client-side so `#<MTK>` is never sent to any server.
 */
export function parseTransferMagicUrl(rawUrl: string): ParsedMagicLink {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid transfer URL.");
  }

  assertSafeCliOrigin(parsed, "Transfer URL");

  const pathMatch = /^\/d\/([^/]+)\/?$/.exec(parsed.pathname);
  const transferUuid = pathMatch?.[1] ?? "";
  if (!UUID_REGEX.test(transferUuid)) {
    throw new Error(
      "Transfer URL must follow <origin>/d/<transfer-uuid>#<key> format.",
    );
  }

  const fragmentKey = parsed.hash.replace(/^#/, "").trim();
  if (!fragmentKey || !/^[A-Za-z0-9_-]+$/.test(fragmentKey)) {
    throw new Error(
      "Transfer URL is missing the #<MTK> decryption fragment.",
    );
  }

  return {
    origin: parsed.origin,
    transferUuid: transferUuid.toLowerCase(),
    fragmentKey,
  };
}

/**
 * Parses a public Gateward Dropbox URL (`<origin>/u/<dropbox-uuid>`).
 */
export function parseDropboxPublicUrl(rawUrl: string): ParsedDropboxPublicUrl {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid dropbox URL.");
  }

  assertSafeCliOrigin(parsed, "Dropbox URL");

  const pathMatch = /^\/u\/([^/]+)\/?$/.exec(parsed.pathname);
  const dropboxId = pathMatch?.[1] ?? "";
  if (!UUID_REGEX.test(dropboxId)) {
    throw new Error(
      "Dropbox URL must follow <origin>/u/<dropbox-uuid> format.",
    );
  }

  return {
    origin: parsed.origin,
    dropboxId: dropboxId.toLowerCase(),
  };
}

function consumeFlagValue(
  argv: readonly string[],
  index: number,
  flag: string,
): string {
  const next = argv[index + 1];
  if (next === undefined) {
    throw new Error(`Missing value after ${flag}.`);
  }
  return next;
}

/**
 * Parses Gateward CLI arguments cleanly into a typed command descriptor.
 */
export function parseCliArgs(argv: readonly string[]): ParsedCliCommand {
  if (
    argv.length === 0 ||
    argv[0] === "--help" ||
    argv[0] === "-h" ||
    argv[0] === "help"
  ) {
    return { kind: "help" };
  }

  const subcommand = argv[0];
  if (subcommand === "version" || subcommand === "--version" || subcommand === "-v") {
    let json = false;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--json") {
        json = true;
      } else {
        throw new Error(`Unknown option for version: ${arg}`);
      }
    }
    return { kind: "version", json };
  }

  if (subcommand === "completion") {
    let shell: CompletionShell | null = null;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for completion: ${arg}`);
      } else if (!shell) {
        const candidate = arg.trim().toLowerCase();
        if (!(COMPLETION_SHELLS as readonly string[]).includes(candidate)) {
          throw new Error(
            `Unsupported shell "${arg}". Expected one of: ${COMPLETION_SHELLS.join(", ")}.`,
          );
        }
        shell = candidate as CompletionShell;
      } else {
        throw new Error(`Unexpected positional argument: ${arg}`);
      }
    }

    if (!shell) {
      throw new Error(
        `completion requires a shell (${COMPLETION_SHELLS.join(" | ")}).`,
      );
    }

    return { kind: "completion", shell };
  }

  if (subcommand === "send") {
    const files: string[] = [];
    let burn = false;
    let maxDownloads: number | null = null;
    let availableAt: string | null = null;
    let pin: string | null = null;
    let ttlSeconds = CLI_DEFAULT_TTL_SECONDS;
    let apiKey: string | null = null;
    let serverUrl: string | null = null;
    let json = false;
    let stdin = false;

    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--burn" || arg === "--burn-after-view") {
        burn = true;
      } else if (arg === "--max-downloads") {
        const rawMax = consumeFlagValue(argv, i, arg).trim();
        if (!/^\d+$/.test(rawMax)) {
          throw new Error("--max-downloads must be an integer between 1 and 25.");
        }
        const parsedMax = Number.parseInt(rawMax, 10);
        if (parsedMax < 1 || parsedMax > 25) {
          throw new Error("--max-downloads must be between 1 and 25.");
        }
        maxDownloads = parsedMax;
        i += 1;
      } else if (arg === "--available-at") {
        const rawDate = consumeFlagValue(argv, i, arg).trim();
        const ms = Date.parse(rawDate);
        if (!Number.isFinite(ms)) {
          throw new Error(
            `Invalid --available-at ISO-8601 timestamp "${rawDate}".`,
          );
        }
        availableAt = new Date(ms).toISOString();
        i += 1;
      } else if (arg === "--json") {
        json = true;
      } else if (arg === "--stdin") {
        stdin = true;
      } else if (arg === "--pin") {
        pin = consumeFlagValue(argv, i, arg);
        i += 1;
      } else if (arg === "--ttl") {
        ttlSeconds = parseTtlSeconds(consumeFlagValue(argv, i, arg));
        i += 1;
      } else if (arg === "--api-key") {
        apiKey = consumeFlagValue(argv, i, arg).trim();
        i += 1;
      } else if (arg === "--server") {
        serverUrl = consumeFlagValue(argv, i, arg).trim();
        i += 1;
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for send: ${arg}`);
      } else {
        files.push(arg);
      }
    }

    if (burn && maxDownloads !== null && maxDownloads > 1) {
      throw new Error("--burn cannot be combined with --max-downloads > 1.");
    }
    if (maxDownloads === 1) {
      burn = true;
    } else if (burn && maxDownloads === null) {
      maxDownloads = 1;
    }

    return {
      kind: "send",
      files,
      burn,
      maxDownloads,
      availableAt,
      pin,
      ttlSeconds,
      apiKey,
      serverUrl,
      json,
      stdin,
    };
  }

  if (subcommand === "receive") {
    let url: string | null = null;
    let pin: string | null = null;
    let outDir: string | null = null;
    let stdout = false;

    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--stdout") {
        stdout = true;
      } else if (arg === "--pin") {
        pin = consumeFlagValue(argv, i, arg);
        i += 1;
      } else if (arg === "--out") {
        outDir = consumeFlagValue(argv, i, arg);
        i += 1;
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for receive: ${arg}`);
      } else if (!url) {
        url = arg;
      } else {
        throw new Error(`Unexpected positional argument: ${arg}`);
      }
    }

    if (!url) {
      throw new Error("receive requires a transfer magic URL.");
    }

    return {
      kind: "receive",
      url,
      pin,
      outDir,
      stdout,
    };
  }

  if (subcommand === "audit" && argv[1] === "verify") {
    let filePath: string | null = null;
    let json = false;

    for (let i = 2; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--json") {
        json = true;
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for audit verify: ${arg}`);
      } else if (!filePath) {
        filePath = arg;
      } else {
        throw new Error(`Unexpected positional argument: ${arg}`);
      }
    }

    if (!filePath) {
      throw new Error("audit verify requires a path to an exported audit JSON file.");
    }

    return {
      kind: "audit_verify",
      filePath,
      json,
    };
  }

  if (subcommand === "receipt" && argv[1] === "verify") {
    let filePath: string | null = null;
    let publicKey: string | null = null;
    let json = false;

    for (let i = 2; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--json") {
        json = true;
      } else if (arg === "--pubkey") {
        publicKey = consumeFlagValue(argv, i, arg).trim();
        i += 1;
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for receipt verify: ${arg}`);
      } else if (!filePath) {
        filePath = arg;
      } else {
        throw new Error(`Unexpected positional argument: ${arg}`);
      }
    }

    if (!filePath) {
      throw new Error("receipt verify requires a path to a signed receipt JSON file.");
    }

    return {
      kind: "receipt_verify",
      filePath,
      publicKey,
      json,
    };
  }

  if (subcommand === "dropbox" && argv[1] === "upload") {
    let url: string | null = null;
    const files: string[] = [];
    const intake: Record<string, string> = {};
    let json = false;

    for (let i = 2; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--json") {
        json = true;
      } else if (arg === "--intake") {
        const pair = consumeFlagValue(argv, i, arg);
        const eqIdx = pair.indexOf("=");
        if (eqIdx <= 0) {
          throw new Error('--intake requires key=value format (e.g. --intake client="Acme").');
        }
        const key = pair.slice(0, eqIdx).trim();
        const value = pair.slice(eqIdx + 1);
        if (!key) {
          throw new Error("--intake key cannot be empty.");
        }
        intake[key] = value;
        i += 1;
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for dropbox upload: ${arg}`);
      } else if (!url) {
        url = arg;
      } else {
        files.push(arg);
      }
    }

    if (!url) {
      throw new Error("dropbox upload requires a public dropbox URL (<origin>/u/<id>).");
    }
    if (files.length === 0) {
      throw new Error("dropbox upload requires at least one file path.");
    }
    parseDropboxPublicUrl(url);

    return {
      kind: "dropbox_upload",
      url,
      files,
      intake,
      json,
    };
  }

  if (subcommand === "transfers" && argv[1] === "list") {
    let status: "all" | "active" | "burned" | "expired" = "all";
    let limit = 50;
    let apiKey: string | null = null;
    let serverUrl: string | null = null;
    let json = false;

    for (let i = 2; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--json") {
        json = true;
      } else if (arg === "--status") {
        const rawStatus = consumeFlagValue(argv, i, arg).trim().toLowerCase();
        if (
          rawStatus !== "all" &&
          rawStatus !== "active" &&
          rawStatus !== "burned" &&
          rawStatus !== "expired"
        ) {
          throw new Error("--status must be one of: all, active, burned, expired.");
        }
        status = rawStatus;
        i += 1;
      } else if (arg === "--limit") {
        const rawLimit = consumeFlagValue(argv, i, arg).trim();
        if (!/^\d+$/.test(rawLimit)) {
          throw new Error("--limit must be an integer between 1 and 100.");
        }
        const parsedLimit = Number.parseInt(rawLimit, 10);
        if (parsedLimit < 1 || parsedLimit > 100) {
          throw new Error("--limit must be between 1 and 100.");
        }
        limit = parsedLimit;
        i += 1;
      } else if (arg === "--api-key") {
        apiKey = consumeFlagValue(argv, i, arg).trim();
        i += 1;
      } else if (arg === "--server") {
        serverUrl = consumeFlagValue(argv, i, arg).trim();
        i += 1;
      } else {
        throw new Error(`Unknown option for transfers list: ${arg}`);
      }
    }

    return {
      kind: "transfers_list",
      status,
      limit,
      apiKey,
      serverUrl,
      json,
    };
  }

  if (subcommand === "burn") {
    let transferId: string | null = null;
    let apiKey: string | null = null;
    let serverUrl: string | null = null;
    let json = false;

    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === "--help" || arg === "-h") {
        return { kind: "help" };
      } else if (arg === "--json") {
        json = true;
      } else if (arg === "--api-key") {
        apiKey = consumeFlagValue(argv, i, arg).trim();
        i += 1;
      } else if (arg === "--server") {
        serverUrl = consumeFlagValue(argv, i, arg).trim();
        i += 1;
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for burn: ${arg}`);
      } else if (!transferId) {
        transferId = arg.trim().toLowerCase();
      } else {
        throw new Error(`Unexpected positional argument: ${arg}`);
      }
    }

    if (!transferId || !UUID_REGEX.test(transferId)) {
      throw new Error("burn requires a valid transfer UUID.");
    }

    return {
      kind: "burn",
      transferId,
      apiKey,
      serverUrl,
      json,
    };
  }

  throw new Error(`Unknown command: ${argv.join(" ")}`);
}
