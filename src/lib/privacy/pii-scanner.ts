/**
 * 100% browser-local PII & secret pre-flight scanner.
 * All patterns run strictly in linear O(n) time bounded to MAX_PII_SCAN_BYTES
 * with zero third-party libraries and zero plaintext transmitted to servers.
 */

export const MAX_PII_SCAN_BYTES = 256 * 1024;

export type PiiCategory =
  | "private_key"
  | "api_token"
  | "ssn"
  | "payment_card"
  | "routing_number";

export interface PiiSpan {
  readonly category: PiiCategory;
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

export interface PiiScanSummary {
  readonly hasFindings: boolean;
  readonly totalCount: number;
  readonly byCategory: Record<PiiCategory, number>;
  readonly spans: readonly PiiSpan[];
  readonly truncated: boolean;
}

export interface PiiFileFinding {
  readonly fileName: string;
  readonly totalCount: number;
  readonly byCategory: Record<PiiCategory, number>;
  readonly truncated: boolean;
}

export interface PiiFilesScanSummary {
  readonly hasFindings: boolean;
  readonly totalCount: number;
  readonly byCategory: Record<PiiCategory, number>;
  readonly fileFindings: readonly PiiFileFinding[];
}

export const PII_CATEGORY_LABELS: Record<PiiCategory, string> = {
  private_key: "Private keys",
  api_token: "API keys / tokens",
  ssn: "Social Security Numbers",
  payment_card: "Payment card numbers",
  routing_number: "ABA routing numbers",
};

const MASK_BY_CATEGORY: Record<PiiCategory, string> = {
  private_key: "[REDACTED: PRIVATE_KEY]",
  api_token: "[REDACTED: API_TOKEN]",
  ssn: "[REDACTED: SSN]",
  payment_card: "[REDACTED: PAYMENT_CARD]",
  routing_number: "[REDACTED: ROUTING_NUMBER]",
};

function emptyCounts(): Record<PiiCategory, number> {
  return {
    private_key: 0,
    api_token: 0,
    ssn: 0,
    payment_card: 0,
    routing_number: 0,
  };
}

function scanPemPrivateKeys(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  const beginPrefix = "-----BEGIN ";
  let cursor = 0;

  while (cursor < text.length) {
    const startIdx = text.indexOf(beginPrefix, cursor);
    if (startIdx === -1) break;

    const headerEnd = text.indexOf("-----", startIdx + beginPrefix.length);
    if (headerEnd === -1) break;

    const label = text.slice(startIdx + beginPrefix.length, headerEnd).trim();
    if (!label.endsWith("PRIVATE KEY") || label.length > 64 || label.includes("\n")) {
      cursor = headerEnd + 5;
      continue;
    }

    const expectedFooter = `-----END ${label}-----`;
    const footerIdx = text.indexOf(expectedFooter, headerEnd + 5);
    const nextBeginIdx = text.indexOf(beginPrefix, headerEnd + 5);

    let endIdx: number;
    if (
      footerIdx !== -1 &&
      (nextBeginIdx === -1 || footerIdx < nextBeginIdx)
    ) {
      endIdx = footerIdx + expectedFooter.length;
    } else {
      // Mask to the end of the header line if footer is absent/truncated.
      const newlineIdx = text.indexOf("\n", headerEnd + 5);
      endIdx = newlineIdx === -1 ? text.length : newlineIdx;
    }

    spans.push({
      category: "private_key",
      start: startIdx,
      end: endIdx,
      replacement: MASK_BY_CATEGORY.private_key,
    });
    cursor = endIdx;
  }

  return spans;
}

const API_TOKEN_PATTERNS: readonly RegExp[] = [
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,96}\b/g,
  /\bgh[pousr]_[0-9A-Za-z_]{20,96}\b/g,
  /\bgithub_pat_[0-9A-Za-z_]{20,128}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,96}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bglpat-[0-9A-Za-z_-]{20,64}\b/g,
];

function scanApiTokens(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  for (const pattern of API_TOKEN_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      spans.push({
        category: "api_token",
        start: match.index,
        end: match.index + match[0].length,
        replacement: MASK_BY_CATEGORY.api_token,
      });
    }
  }
  return spans;
}

function isValidSsnParts(area: number, group: number, serial: number): boolean {
  if (area === 0 || area === 666 || area >= 900) return false;
  if (group === 0) return false;
  if (serial === 0) return false;
  return true;
}

function scanSsns(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  const ssnRegex = /\b(\d{3})-(\d{2})-(\d{4})\b/g;
  let match: RegExpExecArray | null;
  while ((match = ssnRegex.exec(text)) !== null) {
    const area = Number(match[1]);
    const group = Number(match[2]);
    const serial = Number(match[3]);
    if (!isValidSsnParts(area, group, serial)) continue;

    spans.push({
      category: "ssn",
      start: match.index,
      end: match.index + match[0].length,
      replacement: MASK_BY_CATEGORY.ssn,
    });
  }
  return spans;
}

function isWordOrDigitChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function isDigitCode(code: number): boolean {
  return code >= 48 && code <= 57;
}

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function hasValidCardIinPrefix(digits: string): boolean {
  const len = digits.length;
  if (len < 13 || len > 19) return false;

  if (digits.startsWith("4")) {
    return len === 13 || len === 16 || len === 19;
  }

  const p2 = Number(digits.slice(0, 2));
  const p3 = Number(digits.slice(0, 3));
  const p4 = Number(digits.slice(0, 4));
  const p6 = len >= 6 ? Number(digits.slice(0, 6)) : 0;

  if ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) {
    return len === 16;
  }
  if (p2 === 34 || p2 === 37) {
    return len === 15;
  }
  if (
    digits.startsWith("6011") ||
    digits.startsWith("65") ||
    (p3 >= 644 && p3 <= 649) ||
    (p6 >= 622126 && p6 <= 622925)
  ) {
    return len === 16 || len === 19;
  }
  if ((p3 >= 300 && p3 <= 305) || p2 === 36 || p2 === 38) {
    return len === 14 || len === 16;
  }
  if (p4 >= 3528 && p4 <= 3589) {
    return len === 16 || len === 19;
  }

  return false;
}

function scanPaymentCards(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  let i = 0;

  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (!isDigitCode(code)) {
      i += 1;
      continue;
    }

    if (i > 0 && isWordOrDigitChar(text.charCodeAt(i - 1))) {
      while (i < text.length && isDigitCode(text.charCodeAt(i))) {
        i += 1;
      }
      continue;
    }

    let j = i;
    let digits = "";
    let lastDigitEnd = i;
    let overflowed = false;

    while (j < text.length) {
      const c = text.charCodeAt(j);
      if (isDigitCode(c)) {
        digits += text[j]!;
        j += 1;
        lastDigitEnd = j;
        if (digits.length > 19) {
          overflowed = true;
          break;
        }
      } else if ((c === 32 || c === 45) && j + 1 < text.length && isDigitCode(text.charCodeAt(j + 1))) {
        j += 1;
      } else {
        break;
      }
    }

    if (
      !overflowed &&
      lastDigitEnd < text.length &&
      isWordOrDigitChar(text.charCodeAt(lastDigitEnd))
    ) {
      i = lastDigitEnd + 1;
      continue;
    }

    if (
      !overflowed &&
      hasValidCardIinPrefix(digits) &&
      passesLuhn(digits)
    ) {
      spans.push({
        category: "payment_card",
        start: i,
        end: lastDigitEnd,
        replacement: MASK_BY_CATEGORY.payment_card,
      });
      i = lastDigitEnd;
    } else {
      i = Math.max(i + 1, lastDigitEnd);
    }
  }

  return spans;
}

function passesAbaChecksum(digits: string): boolean {
  if (digits.length !== 9) return false;
  const prefix = Number(digits.slice(0, 2));
  const validPrefix =
    (prefix >= 0 && prefix <= 12) ||
    (prefix >= 21 && prefix <= 32) ||
    (prefix >= 61 && prefix <= 72) ||
    prefix === 80;
  if (!validPrefix) return false;

  const d = digits.split("").map((ch) => Number(ch));
  const total =
    3 * (d[0]! + d[3]! + d[6]!) +
    7 * (d[1]! + d[4]! + d[7]!) +
    (d[2]! + d[5]! + d[8]!);
  return total % 10 === 0;
}

const ROUTING_CONTEXT_REGEX = /\b(?:routing|aba|rtn|wire|ach|bank)\b/i;

function scanRoutingNumbers(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  const regex = /\b(\d{9})\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const digits = match[1]!;
    if (!passesAbaChecksum(digits)) continue;

    const windowStart = Math.max(0, match.index - 64);
    const windowEnd = Math.min(text.length, match.index + digits.length + 24);
    const contextSlice = text.slice(windowStart, windowEnd);
    if (!ROUTING_CONTEXT_REGEX.test(contextSlice)) continue;

    spans.push({
      category: "routing_number",
      start: match.index,
      end: match.index + digits.length,
      replacement: MASK_BY_CATEGORY.routing_number,
    });
  }
  return spans;
}

const CATEGORY_PRIORITY: Record<PiiCategory, number> = {
  private_key: 5,
  api_token: 4,
  ssn: 3,
  payment_card: 2,
  routing_number: 1,
};

/**
 * Sorts spans left-to-right and merges overlapping spans deterministically
 * (higher-severity category wins on equal/contained bounds).
 */
export function mergeOverlappingSpans(spans: readonly PiiSpan[]): PiiSpan[] {
  if (spans.length === 0) return [];

  const sorted = [...spans].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const lenDiff = (b.end - b.start) - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return CATEGORY_PRIORITY[b.category] - CATEGORY_PRIORITY[a.category];
  });

  const merged: PiiSpan[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]!;
    const prev = merged[merged.length - 1]!;
    if (current.start < prev.end) {
      const winner =
        CATEGORY_PRIORITY[current.category] > CATEGORY_PRIORITY[prev.category]
          ? current
          : prev;
      merged[merged.length - 1] = {
        category: winner.category,
        start: prev.start,
        end: Math.max(prev.end, current.end),
        replacement: winner.replacement,
      };
    } else {
      merged.push(current);
    }
  }

  return merged;
}

/**
 * Scans plain text locally in O(n) time capped at MAX_PII_SCAN_BYTES.
 */
export function scanTextForPii(inputText: string): PiiScanSummary {
  const truncated = inputText.length > MAX_PII_SCAN_BYTES;
  const text = truncated ? inputText.slice(0, MAX_PII_SCAN_BYTES) : inputText;

  const rawSpans: PiiSpan[] = [
    ...scanPemPrivateKeys(text),
    ...scanApiTokens(text),
    ...scanSsns(text),
    ...scanPaymentCards(text),
    ...scanRoutingNumbers(text),
  ];

  const spans = mergeOverlappingSpans(rawSpans);
  const byCategory = emptyCounts();
  for (const span of spans) {
    byCategory[span.category] += 1;
  }

  return {
    hasFindings: spans.length > 0,
    totalCount: spans.length,
    byCategory,
    spans,
    truncated,
  };
}

/**
 * Masks all detected PII/secret spans cleanly in one left-to-right pass.
 */
export function maskPiiInText(inputText: string): {
  maskedText: string;
  maskedCount: number;
} {
  const summary = scanTextForPii(inputText);
  if (!summary.hasFindings) {
    return { maskedText: inputText, maskedCount: 0 };
  }

  let result = "";
  let cursor = 0;
  for (const span of summary.spans) {
    result += inputText.slice(cursor, span.start);
    result += span.replacement;
    cursor = span.end;
  }
  result += inputText.slice(cursor);

  return {
    maskedText: result,
    maskedCount: summary.spans.length,
  };
}

const TEXT_FILE_EXTENSIONS = new Set([
  ".txt",
  ".csv",
  ".tsv",
  ".json",
  ".pem",
  ".key",
  ".env",
  ".log",
  ".md",
  ".xml",
  ".yaml",
  ".yml",
  ".conf",
  ".ini",
]);

const TEXT_FILE_MIME_EXACT = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/x-pem-file",
  "application/pkcs8",
]);

export function isScannableTextFile(
  file: Pick<File, "name" | "type">,
): boolean {
  const mime = file.type.trim().toLowerCase().split(";")[0] ?? "";
  if (mime.startsWith("text/") || TEXT_FILE_MIME_EXACT.has(mime)) {
    return true;
  }
  const dotIdx = file.name.lastIndexOf(".");
  if (dotIdx !== -1) {
    const ext = file.name.slice(dotIdx).toLowerCase();
    return TEXT_FILE_EXTENSIONS.has(ext);
  }
  return false;
}

/**
 * Reads up to MAX_PII_SCAN_BYTES from each staged text-like file in browser RAM
 * and aggregates findings per category and file without modifying or uploading files.
 */
export async function scanFilesForPii(
  files: readonly File[],
): Promise<PiiFilesScanSummary> {
  const byCategory = emptyCounts();
  const fileFindings: PiiFileFinding[] = [];
  let totalCount = 0;

  for (const file of files) {
    if (!isScannableTextFile(file) || file.size === 0) continue;

    const slice = file.slice(0, MAX_PII_SCAN_BYTES);
    const snippet = await slice.text();
    const summary = scanTextForPii(snippet);
    if (!summary.hasFindings) continue;

    totalCount += summary.totalCount;
    for (const key of Object.keys(byCategory) as PiiCategory[]) {
      byCategory[key] += summary.byCategory[key];
    }
    fileFindings.push({
      fileName: file.name,
      totalCount: summary.totalCount,
      byCategory: summary.byCategory,
      truncated: file.size > MAX_PII_SCAN_BYTES || summary.truncated,
    });
  }

  return {
    hasFindings: totalCount > 0,
    totalCount,
    byCategory,
    fileFindings,
  };
}
