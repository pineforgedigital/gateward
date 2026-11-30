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

const URL_WITH_FRAGMENT_RE = /(https?:\/\/[^\s#]*)#[^\s]+/gi;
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
    (_match, baseUrl: string) => {
      redactedCount += 1;
      return `${baseUrl}#${FRAGMENT_REDACTION_MARKER}`;
    },
  );

  const withoutStandaloneTokens = withoutUrlFragments.replace(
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

export const submitAbuseReportSchema = z.object({
  target_kind: abuseTargetKindSchema,
  target_id: abuseUuidSchema,
  category: abuseCategorySchema,
  reason: z
    .string()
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
