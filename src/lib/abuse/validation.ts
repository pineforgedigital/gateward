import { z } from "zod";

export const ABUSE_TARGET_KINDS = ["transfer", "dropbox", "room"] as const;
export type AbuseTargetKind = (typeof ABUSE_TARGET_KINDS)[number];

export const ABUSE_CATEGORIES = [
  "phishing",
  "malware",
  "harassment",
  "illegal_content",
  "spam",
  "other",
] as const;
export type AbuseCategory = (typeof ABUSE_CATEGORIES)[number];

export const ABUSE_REPORT_STATUSES = ["open", "dismissed", "actioned"] as const;
export type AbuseReportStatus = (typeof ABUSE_REPORT_STATUSES)[number];

export const MIN_ABUSE_REASON_LENGTH = 10;
export const MAX_ABUSE_REASON_LENGTH = 500;
export const MAX_RESOLUTION_NOTE_LENGTH = 300;

export const FRAGMENT_REDACTION_MARKER = "[fragment-redacted]";

const URL_WITH_FRAGMENT_RE =
  /(?:https?:\/\/|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\/|\/(?:d|u|r|p)\/)[^\s#]*#[^\s]+/gi;
const UUID_WITH_FRAGMENT_RE =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})#[^\s]+/gi;
const STANDALONE_FRAGMENT_TOKEN_RE = /(?<![A-Za-z0-9_/-])#[A-Za-z0-9_-]{16,}/g;
const DISALLOWED_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Strips any `#fragment` key material pasted inside URLs or standalone `#<token>` strings
 * so accidental decryption keys never cross the zero-knowledge boundary or enter logs/DB.
 */
export function stripFragmentKeysFromText(raw: string): {
  readonly sanitized: string;
  readonly redactedCount: number;
} {
  let redactedCount = 0;

  const cleanedControl = raw.replace(DISALLOWED_CONTROL_CHARS_RE, "");

  const withoutUrlFragments = cleanedControl.replace(
    URL_WITH_FRAGMENT_RE,
    (fullMatch) => {
      const hashIdx = fullMatch.indexOf("#");
      const baseUrl = hashIdx >= 0 ? fullMatch.slice(0, hashIdx) : fullMatch;
      const fragmentPart = hashIdx >= 0 ? fullMatch.slice(hashIdx + 1) : "";
      if (fragmentPart === FRAGMENT_REDACTION_MARKER) {
        return fullMatch;
      }
      redactedCount += 1;
      return `${baseUrl}#${FRAGMENT_REDACTION_MARKER}`;
    },
  );

  const withoutUuidFragments = withoutUrlFragments.replace(
    UUID_WITH_FRAGMENT_RE,
    (fullMatch, uuid: string) => {
      if (fullMatch.endsWith(`#${FRAGMENT_REDACTION_MARKER}`)) {
        return fullMatch;
      }
      redactedCount += 1;
      return `${uuid}#${FRAGMENT_REDACTION_MARKER}`;
    },
  );

  const withoutStandaloneTokens = withoutUuidFragments.replace(
    STANDALONE_FRAGMENT_TOKEN_RE,
    (match) => {
      if (match === `#${FRAGMENT_REDACTION_MARKER}`) {
        return match;
      }
      redactedCount += 1;
      return `#${FRAGMENT_REDACTION_MARKER}`;
    },
  );

  return {
    sanitized: withoutStandaloneTokens.trim(),
    redactedCount,
  };
}

export const abuseTargetKindSchema = z.enum(ABUSE_TARGET_KINDS);
export const abuseCategorySchema = z.enum(ABUSE_CATEGORIES);
export const abuseReportStatusSchema = z.enum(ABUSE_REPORT_STATUSES);

export const abuseUuidSchema = z.string().uuid("Identifier must be a valid UUID.");

export interface ParsedAbuseTargetInput {
  readonly displayValue: string;
  readonly targetKind: AbuseTargetKind | null;
  readonly targetId: string | null;
  readonly fragmentStripped: boolean;
}

const GATEWARD_RESOURCE_PATH_RE =
  /\/(d|u|r)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?]|$)/i;

/**
 * Strips any `#fragment` decryption key from a pasted Gateward link or resource ID
 * before it enters component state, and extracts the target kind and UUID if valid.
 */
export function parseAbuseTargetInput(raw: string): ParsedAbuseTargetInput {
  const cleaned = raw.replace(DISALLOWED_CONTROL_CHARS_RE, "");
  const hashIdx = cleaned.indexOf("#");
  const fragmentStripped = hashIdx >= 0;
  const withoutHash = fragmentStripped ? cleaned.slice(0, hashIdx) : cleaned;
  const trimmed = withoutHash.trim();

  if (trimmed.length === 0) {
    return {
      displayValue: withoutHash,
      targetKind: null,
      targetId: null,
      fragmentStripped,
    };
  }

  let candidatePath = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsedUrl = new URL(trimmed);
      candidatePath = `${parsedUrl.pathname}${parsedUrl.search}`;
    } catch {
      candidatePath = trimmed;
    }
  }

  const pathMatch = candidatePath.match(GATEWARD_RESOURCE_PATH_RE);
  if (pathMatch) {
    const seg = pathMatch[1]?.toLowerCase();
    const uuid = pathMatch[2]?.toLowerCase() ?? "";
    const targetKind: AbuseTargetKind | null =
      seg === "d"
        ? "transfer"
        : seg === "u"
          ? "dropbox"
          : seg === "r"
            ? "room"
            : null;
    if (targetKind && abuseUuidSchema.safeParse(uuid).success) {
      return {
        displayValue: withoutHash,
        targetKind,
        targetId: uuid,
        fragmentStripped,
      };
    }
  }

  if (abuseUuidSchema.safeParse(trimmed).success) {
    return {
      displayValue: withoutHash,
      targetKind: null,
      targetId: trimmed.toLowerCase(),
      fragmentStripped,
    };
  }

  return {
    displayValue: withoutHash,
    targetKind: null,
    targetId: null,
    fragmentStripped,
  };
}

export const submitAbuseReportSchema = z.object({
  target_kind: abuseTargetKindSchema,
  target_id: abuseUuidSchema,
  category: abuseCategorySchema,
  reason: z
    .string()
    .max(4000, "Reason input is too long.")
    .transform((val) => stripFragmentKeysFromText(val).sanitized)
    .refine(
      (val) => val.length >= MIN_ABUSE_REASON_LENGTH,
      `Please provide at least ${MIN_ABUSE_REASON_LENGTH} characters describing the concern.`,
    )
    .refine(
      (val) => val.length <= MAX_ABUSE_REASON_LENGTH,
      `Reason must be ${MAX_ABUSE_REASON_LENGTH} characters or fewer.`,
    ),
});

export const triageAbuseReportSchema = z.object({
  status: z.enum(["dismissed", "actioned"]),
  resolution_note: z
    .string()
    .max(4000, "Resolution note input is too long.")
    .optional()
    .transform((val) =>
      val === undefined ? undefined : stripFragmentKeysFromText(val).sanitized,
    )
    .refine(
      (val) => val === undefined || val.length <= MAX_RESOLUTION_NOTE_LENGTH,
      `Resolution note must be ${MAX_RESOLUTION_NOTE_LENGTH} characters or fewer.`,
    ),
});

export const operatorLookupQuerySchema = z.object({
  target_kind: abuseTargetKindSchema,
  target_id: abuseUuidSchema,
});

export const operatorTakedownSchema = z.object({
  target_kind: abuseTargetKindSchema,
  target_id: abuseUuidSchema,
  reason: z
    .string()
    .max(4000, "Takedown note input is too long.")
    .optional()
    .transform((val) => {
      if (val === undefined) return "Confirmed safety takedown";
      const cleaned = stripFragmentKeysFromText(val).sanitized;
      return cleaned.length > 0 ? cleaned : "Confirmed safety takedown";
    })
    .refine(
      (val) => val.length <= MAX_RESOLUTION_NOTE_LENGTH,
      `Takedown note must be ${MAX_RESOLUTION_NOTE_LENGTH} characters or fewer.`,
    ),
});
