export const MAX_ACCEPTED_EXTENSIONS = 12;
export const MAX_EXTENSION_CHARS = 10;

export const EXTENSION_PRESETS = [
  { label: "PDF", extensions: ["pdf"] },
  { label: "Images", extensions: ["jpg", "jpeg", "png", "webp"] },
  { label: "Spreadsheets", extensions: ["xlsx", "xls", "csv"] },
  { label: "Documents", extensions: ["pdf", "doc", "docx"] },
] as const;

const EXTENSION_TOKEN_REGEX = /^[a-z0-9]{1,10}$/;

/**
 * Normalizes a single file extension token (strips leading dots, lowercases, validates `[a-z0-9]{1,10}`).
 */
export function normalizeExtensionToken(raw: string): string | null {
  const cleaned = raw.trim().replace(/^\.+/, "").toLowerCase();
  if (!cleaned || !EXTENSION_TOKEN_REGEX.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Normalizes, deduplicates, and caps a list of accepted file extensions.
 */
export function normalizeAcceptedExtensions(
  rawList: readonly string[] | null | undefined,
): string[] {
  if (!rawList || rawList.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of rawList) {
    if (typeof raw !== "string") continue;
    const token = normalizeExtensionToken(raw);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    result.push(token);
    if (result.length >= MAX_ACCEPTED_EXTENSIONS) break;
  }
  return result;
}

/**
 * Parses comma/space/semicolon-separated extension strings entered in the UI.
 */
export function parseExtensionInputCsv(raw: string): string[] {
  if (!raw.trim()) return [];
  const parts = raw.split(/[\s,;]+/);
  return normalizeAcceptedExtensions(parts);
}

/**
 * Extracts the lowercase extension (without leading dot) from a filename, or `""` if none.
 */
export function extractFileExtension(filename: string): string {
  const trimmed = filename.trim();
  const baseStart = Math.max(
    trimmed.lastIndexOf("/"),
    trimmed.lastIndexOf("\\"),
  );
  const basename = baseStart >= 0 ? trimmed.slice(baseStart + 1) : trimmed;
  const dotIdx = basename.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === basename.length - 1) {
    return "";
  }
  return basename.slice(dotIdx + 1).toLowerCase();
}

export interface SlotExtensionCheckResult<T extends { name: string }> {
  readonly matching: T[];
  readonly mismatched: T[];
  readonly allMatch: boolean;
}

/**
 * Checks selected files against a checklist slot's accepted extensions.
 * Empty `acceptedExtensions` permits any file extension.
 */
export function checkFilesAgainstSlotExtensions<T extends { name: string }>(
  files: readonly T[],
  acceptedExtensions: readonly string[],
): SlotExtensionCheckResult<T> {
  const normalized = normalizeAcceptedExtensions(acceptedExtensions);
  if (normalized.length === 0 || files.length === 0) {
    return {
      matching: [...files],
      mismatched: [],
      allMatch: true,
    };
  }
  const allowed = new Set(normalized);
  const matching: T[] = [];
  const mismatched: T[] = [];
  for (const file of files) {
    const ext = extractFileExtension(file.name);
    if (ext && allowed.has(ext)) {
      matching.push(file);
    } else {
      mismatched.push(file);
    }
  }
  return {
    matching,
    mismatched,
    allMatch: mismatched.length === 0,
  };
}

/**
 * Formats an HTML `<input type="file" accept="...">` value from normalized extensions.
 */
export function formatAcceptAttribute(
  acceptedExtensions: readonly string[] | null | undefined,
): string | undefined {
  const normalized = normalizeAcceptedExtensions(acceptedExtensions);
  if (normalized.length === 0) {
    return undefined;
  }
  return normalized.map((ext) => `.${ext}`).join(",");
}
