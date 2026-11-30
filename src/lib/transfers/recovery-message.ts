import {
  formatRecipientMessage,
  RECIPIENT_MESSAGES,
  type RecipientLocale,
} from "@/lib/i18n/recipient";

export type RecoveryResourceKind = "transfer" | "dropbox" | "room";
export type RecoveryReason =
  | "missing_key"
  | "unavailable"
  | "network_interrupted";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeResourceId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = id.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

/**
 * Generates a calm, plain-English (or localized) message referencing only the
 * safe public UUID so guests can ask the sender for a fresh link without
 * Gateward ever learning sender email addresses, filenames, or `#fragment` keys.
 */
export function buildRequestNewLinkMessage(params: {
  kind: RecoveryResourceKind;
  resourceId?: string | null;
  reason: Exclude<RecoveryReason, "network_interrupted">;
  locale?: RecipientLocale;
}): string {
  const safeId = sanitizeResourceId(params.resourceId);
  const dict = RECIPIENT_MESSAGES[params.locale ?? "en"].recovery.messages;

  if (params.kind === "transfer") {
    const ref = safeId
      ? formatRecipientMessage(dict.transferRef, { id: safeId })
      : "";
    return formatRecipientMessage(
      params.reason === "missing_key"
        ? dict.transferMissingKey
        : dict.transferUnavailable,
      { ref },
    );
  }

  if (params.kind === "dropbox") {
    const ref = safeId
      ? formatRecipientMessage(dict.dropboxRef, { id: safeId })
      : "";
    return formatRecipientMessage(dict.dropboxUnavailable, { ref });
  }

  const ref = safeId
    ? formatRecipientMessage(dict.roomRef, { id: safeId })
    : "";
  return formatRecipientMessage(
    params.reason === "missing_key"
      ? dict.roomMissingKey
      : dict.roomUnavailable,
    { ref },
  );
}
