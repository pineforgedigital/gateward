export const CLI_DEFAULT_TTL_SECONDS = 86_400;
export const CLI_MIN_TTL_SECONDS = 300;
export const CLI_MAX_TTL_SECONDS = 604_800;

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

export interface ParsedHelpCommand {
  readonly kind: "help";
}

export type ParsedCliCommand =
  | ParsedSendCommand
  | ParsedReceiveCommand
  | ParsedAuditVerifyCommand
  | ParsedReceiptVerifyCommand
  | ParsedHelpCommand;

export interface ParsedMagicLink {
  readonly origin: string;
  readonly transferUuid: string;
  readonly fragmentKey: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Parses a TTL string (`300`, `1h`, `24h`, `7d`, `15m`, `600s`) into bounded seconds.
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
      `TTL must be between ${CLI_MIN_TTL_SECONDS}s (5m) and ${CLI_MAX_TTL_SECONDS}s (7d).`,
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

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Transfer URL must use http:// or https://.");
  }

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
      } else if (arg === "--burn") {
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

  throw new Error(`Unknown command: ${argv.join(" ")}`);
}
