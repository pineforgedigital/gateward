export const MAX_RENAME_PATTERN_CHARS = 80;
export const MAX_DOWNLOAD_FILENAME_CHARS = 120;

export const ALLOWED_RENAME_TOKENS = [
  "matter",
  "slot",
  "dropbox",
  "date",
  "index",
  "orig",
] as const;

export type RenameToken = (typeof ALLOWED_RENAME_TOKENS)[number];

export const DEFAULT_RENAME_PATTERN_PRESETS = [
  {
    label: "Document + Date",
    description: "Clean name with the upload date and file number",
    pattern: "{slot}_{date}_{index}",
  },
  {
    label: "Client Folder + Document + Date",
    description: "Great for keeping tax or legal folders organized",
    pattern: "{matter}_{slot}_{date}_{index}",
  },
  {
    label: "Request + Document + Original",
    description: "Keeps the client's original filename at the end",
    pattern: "{dropbox}_{slot}_{orig}",
  },
] as const;

const ALLOWED_TOKENS_SET = new Set<string>(ALLOWED_RENAME_TOKENS);
const PATTERN_ALLOWED_CHARS_REGEX = /^[A-Za-z0-9_{}.-]+$/;
const WINDOWS_RESERVED_BASENAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

export type RenamePatternValidationResult =
  | { readonly ok: true; readonly pattern: string | null }
  | { readonly ok: false; readonly error: string };

/**
 * Validates a structural zero-knowledge client rename pattern.
 * Allows only safe tokens (`{matter}`, `{slot}`, `{dropbox}`, `{date}`, `{index}`, `{orig}`)
 * and neutral slug characters (`[A-Za-z0-9_{}.-]`) — never path separators or control chars.
 */
export function validateRenamePattern(
  raw: string | null | undefined,
): RenamePatternValidationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, pattern: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, pattern: null };
  }
  if (trimmed.length > MAX_RENAME_PATTERN_CHARS) {
    return {
      ok: false,
      error: `Rename pattern must be ${MAX_RENAME_PATTERN_CHARS} characters or fewer.`,
    };
  }
  if (!PATTERN_ALLOWED_CHARS_REGEX.test(trimmed) || trimmed.includes("..")) {
    return {
      ok: false,
      error:
        "Rename pattern may only use letters, digits, _, -, ., and supported {tokens}.",
    };
  }

  let cursor = 0;
  let hasContentOrToken = false;
  while (cursor < trimmed.length) {
    const open = trimmed.indexOf("{", cursor);
    if (open === -1) {
      if (trimmed.slice(cursor).includes("}")) {
        return { ok: false, error: "Rename pattern contains an unmatched '}'." };
      }
      if (/[A-Za-z0-9]/.test(trimmed.slice(cursor))) {
        hasContentOrToken = true;
      }
      break;
    }
    if (trimmed.slice(cursor, open).includes("}")) {
      return { ok: false, error: "Rename pattern contains an unmatched '}'." };
    }
    if (/[A-Za-z0-9]/.test(trimmed.slice(cursor, open))) {
      hasContentOrToken = true;
    }
    const close = trimmed.indexOf("}", open + 1);
    if (close === -1) {
      return { ok: false, error: "Rename pattern contains an unclosed '{'." };
    }
    const tokenName = trimmed.slice(open + 1, close);
    if (!ALLOWED_TOKENS_SET.has(tokenName)) {
      return {
        ok: false,
        error: `Unsupported rename token "{${tokenName}}". Allowed: {matter}, {slot}, {dropbox}, {date}, {index}, {orig}.`,
      };
    }
    hasContentOrToken = true;
    cursor = close + 1;
  }

  if (!hasContentOrToken) {
    return {
      ok: false,
      error: "Rename pattern must include at least one token or alphanumeric label.",
    };
  }

  return { ok: true, pattern: trimmed };
}

/**
 * Sanitizes any arbitrary string (such as a browser-decrypted matter title or original filename)
 * into a filesystem-safe basename segment without path traversal or control bytes.
 */
export function sanitizeFilenameSegment(
  raw: string | null | undefined,
  maxLength: number = 48,
): string {
  if (!raw) return "";
  const normalized = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "");

  if (!normalized) return "";
  return normalized.slice(0, maxLength).replace(/[_-]+$/g, "");
}

function splitNameAndExtension(originalName: string): {
  stem: string;
  extension: string;
} {
  const baseStart = Math.max(
    originalName.lastIndexOf("/"),
    originalName.lastIndexOf("\\"),
  );
  const basename =
    baseStart >= 0 ? originalName.slice(baseStart + 1) : originalName;
  const dotIdx = basename.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === basename.length - 1) {
    return {
      stem: sanitizeFilenameSegment(basename, 64) || "file",
      extension: "",
    };
  }
  const rawStem = basename.slice(0, dotIdx);
  const rawExt = basename
    .slice(dotIdx + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12);
  return {
    stem: sanitizeFilenameSegment(rawStem, 64) || "file",
    extension: rawExt,
  };
}

function formatUtcDateSlug(isoOrNow?: string | null): string {
  const parsed = isoOrNow ? new Date(isoOrNow) : new Date();
  const safe = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  return safe.toISOString().slice(0, 10);
}

function sanitizeExpandedStem(rawStem: string): string {
  const cleaned = rawStem
    .replace(/\.+/g, "_")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/-+/g, "-")
    .replace(/[_-]*-[_-]*/g, "-")
    .replace(/^[_.-]+|[_.-]+$/g, "");

  if (!cleaned) return "";
  if (WINDOWS_RESERVED_BASENAMES.has(cleaned.toLowerCase())) {
    return `file_${cleaned}`;
  }
  return cleaned;
}

export interface ResolveDownloadFilenameInput {
  readonly pattern: string | null | undefined;
  readonly originalName: string;
  readonly matterLabel?: string | null;
  readonly slotKey?: string | null;
  readonly slotLabel?: string | null;
  readonly dropboxTitle?: string | null;
  readonly submittedAtIso?: string | null;
  readonly index: number;
  readonly totalFiles: number;
}

/**
 * Expands a structural rename pattern strictly in the browser using local decrypted context,
 * preserving the original file extension and guarding against traversal/reserved filenames.
 */
export function resolveDownloadFilename(
  input: ResolveDownloadFilenameInput,
): string {
  const { stem: origStem, extension } = splitNameAndExtension(input.originalName);
  const extSuffix = extension ? `.${extension}` : "";
  const fallbackName = `${origStem}${extSuffix}`.slice(0, MAX_DOWNLOAD_FILENAME_CHARS);

  const validated = validateRenamePattern(input.pattern);
  if (!validated.ok || !validated.pattern) {
    return fallbackName;
  }

  const indexWidth = Math.max(2, String(Math.max(1, input.totalFiles)).length);
  const indexToken = String(Math.max(1, input.index + 1)).padStart(
    indexWidth,
    "0",
  );

  const tokenValues: Record<RenameToken, string> = {
    matter: sanitizeFilenameSegment(input.matterLabel, 36),
    slot: sanitizeFilenameSegment(input.slotKey || input.slotLabel, 36),
    dropbox: sanitizeFilenameSegment(input.dropboxTitle, 36),
    date: formatUtcDateSlug(input.submittedAtIso),
    index: indexToken,
    orig: origStem,
  };

  const expanded = validated.pattern.replace(
    /\{(matter|slot|dropbox|date|index|orig)\}/g,
    (_, key: RenameToken) => tokenValues[key] ?? "",
  );

  let finalStem = sanitizeExpandedStem(expanded);
  if (!finalStem) {
    finalStem = origStem;
  }
  if (WINDOWS_RESERVED_BASENAMES.has(finalStem.toLowerCase())) {
    finalStem = `file_${finalStem}`;
  }

  const maxStemLen = Math.max(8, MAX_DOWNLOAD_FILENAME_CHARS - extSuffix.length);
  if (finalStem.length > maxStemLen) {
    finalStem = finalStem.slice(0, maxStemLen).replace(/[_-]+$/g, "") || "file";
  }

  return `${finalStem}${extSuffix}`;
}

export interface BundleRenameContext {
  readonly pattern: string | null | undefined;
  readonly matterLabel?: string | null;
  readonly slotKey?: string | null;
  readonly slotLabel?: string | null;
  readonly dropboxTitle?: string | null;
  readonly submittedAtIso?: string | null;
}

/**
 * Resolves clean download filenames for every file in a decrypted bundle and deduplicates collisions.
 */
export function resolveBundleDownloadFilenames(
  files: readonly { name: string }[],
  context: BundleRenameContext,
): string[] {
  const usedNames = new Map<string, number>();

  return files.map((file, idx) => {
    const candidate = resolveDownloadFilename({
      pattern: context.pattern,
      originalName: file.name,
      matterLabel: context.matterLabel,
      slotKey: context.slotKey,
      slotLabel: context.slotLabel,
      dropboxTitle: context.dropboxTitle,
      submittedAtIso: context.submittedAtIso,
      index: idx,
      totalFiles: files.length,
    });

    const lower = candidate.toLowerCase();
    const seenCount = usedNames.get(lower) ?? 0;
    usedNames.set(lower, seenCount + 1);
    if (seenCount === 0) {
      return candidate;
    }

    const dotIdx = candidate.lastIndexOf(".");
    const hasExt = dotIdx > 0;
    const stem = hasExt ? candidate.slice(0, dotIdx) : candidate;
    const ext = hasExt ? candidate.slice(dotIdx) : "";
    const dedupSuffix = `_${seenCount + 1}`;
    const maxStem = Math.max(4, MAX_DOWNLOAD_FILENAME_CHARS - ext.length - dedupSuffix.length);
    return `${stem.slice(0, maxStem)}${dedupSuffix}${ext}`;
  });
}
