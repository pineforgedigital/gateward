import { formatBytes } from "@/lib/transfers/format";

const UTC_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function sanitizeInlineText(raw: string, maxChars = 160): string {
  return raw
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

/**
 * Formats an ISO-8601 expiration timestamp into a clear, timezone-unambiguous
 * UTC string suitable for pasting into client emails or messages.
 */
export function formatEmailReadyExpiry(expiresAtIso: string): string {
  const date = new Date(expiresAtIso);
  if (Number.isNaN(date.getTime())) {
    return "Upon expiration";
  }
  const month = UTC_MONTHS[date.getUTCMonth()] ?? "Jan";
  const day = date.getUTCDate();
  const year = date.getUTCFullYear();
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${month} ${day}, ${year}, ${hours}:${minutes} UTC`;
}

export interface TransferEmailReadyBlockParams {
  readonly shareUrl: string;
  readonly expiresAt: string;
  readonly burnAfterView: boolean;
  readonly pinProtected: boolean;
}

/**
 * Formats a clean, plain-English email/message snippet for an outbound transfer.
 * Includes the private link, expiration, viewing policy, and a reminder to share
 * any passcode separately (never embedding sensitive passcodes or filenames).
 */
export function buildTransferEmailReadyBlock(
  params: TransferEmailReadyBlockParams,
): string {
  const cleanUrl = sanitizeInlineText(params.shareUrl, 1024);
  const expiryLabel = formatEmailReadyExpiry(params.expiresAt);
  const accessLines = [
    `- Link expires: ${expiryLabel}`,
    params.burnAfterView
      ? "- Viewing policy: Deletes automatically after 1 view (burn after viewing)"
      : "- Viewing policy: Available until expiration",
  ];

  if (params.pinProtected) {
    accessLines.push(
      "- Passcode: Required (I will share the passcode separately)",
    );
  }

  return [
    "I've shared an encrypted item with you via Gateward (no account required):",
    "",
    "Open secure link:",
    cleanUrl,
    "",
    "Access details:",
    ...accessLines,
    "",
    "Everything decrypts privately in your browser.",
  ].join("\n");
}

export interface FileRequestEmailReadyBlockParams {
  readonly title: string;
  readonly shareUrl: string;
  readonly expiresAt: string;
  readonly maxSizeBytes?: number | null;
  readonly organizationName?: string | null;
  readonly checklistLabels?: readonly string[];
}

/**
 * Formats a clean, plain-English email/message snippet for an inbound File Request (/u/[id]).
 * Never includes private keys or sensitive secrets; includes link, expiration, size cap,
 * and optional checklist slot labels so recipients know what to upload.
 */
export function buildFileRequestEmailReadyBlock(
  params: FileRequestEmailReadyBlockParams,
): string {
  const cleanTitle = sanitizeInlineText(params.title, 140) || "File Request";
  const cleanUrl = sanitizeInlineText(params.shareUrl, 1024);
  const cleanOrg = params.organizationName
    ? sanitizeInlineText(params.organizationName, 100)
    : "";
  const expiryLabel = formatEmailReadyExpiry(params.expiresAt);

  const detailLines = [`- Link expires: ${expiryLabel}`];
  if (
    typeof params.maxSizeBytes === "number" &&
    Number.isFinite(params.maxSizeBytes) &&
    params.maxSizeBytes > 0
  ) {
    detailLines.push(`- Max upload size: ${formatBytes(params.maxSizeBytes)}`);
  }

  const cleanChecklist = (params.checklistLabels ?? [])
    .map((label) => sanitizeInlineText(label, 80))
    .filter(Boolean);
  if (cleanChecklist.length > 0) {
    const shown = cleanChecklist.slice(0, 8);
    const suffix =
      cleanChecklist.length > shown.length
        ? `, and ${cleanChecklist.length - shown.length} more`
        : "";
    detailLines.push(`- Requested items: ${shown.join(", ")}${suffix}`);
  }

  const senderContext = cleanOrg ? ` for ${cleanOrg}` : "";

  return [
    `Please use the secure Gateward upload link below to send files for "${cleanTitle}"${senderContext} (no account required):`,
    "",
    "Upload link:",
    cleanUrl,
    "",
    "Details:",
    ...detailLines,
    "",
    "Your files are encrypted in your browser before upload.",
  ].join("\n");
}
