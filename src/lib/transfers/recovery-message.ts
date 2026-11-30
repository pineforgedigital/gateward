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
 * Generates a calm, plain-English message referencing only the safe public UUID
 * so guests can ask the sender for a fresh link without Gateward ever learning
 * sender email addresses, filenames, or secret `#fragment` keys.
 */
export function buildRequestNewLinkMessage(params: {
  kind: RecoveryResourceKind;
  resourceId?: string | null;
  reason: Exclude<RecoveryReason, "network_interrupted">;
}): string {
  const safeId = sanitizeResourceId(params.resourceId);

  if (params.kind === "transfer") {
    const refPart = safeId ? ` (Transfer ID: ${safeId})` : "";
    if (params.reason === "missing_key") {
      return (
        `Hi — the Gateward link you shared${refPart} looks incomplete because the secret key at the end of the URL (after "#") was cut off. ` +
        `Could you please resend the full link (including everything after "#")?`
      );
    }
    return (
      `Hi — this Gateward delivery link${refPart} is no longer available (it may have expired or already been opened). ` +
      `Could you please send a fresh link when you have a moment?`
    );
  }

  if (params.kind === "dropbox") {
    const refPart = safeId ? ` (Upload request ID: ${safeId})` : "";
    return (
      `Hi — the Gateward upload portal${refPart} is no longer accepting files (it may have expired, reached its limit, or been closed). ` +
      `Could you please send a fresh upload link?`
    );
  }

  const refPart = safeId ? ` (Room ID: ${safeId})` : "";
  if (params.reason === "missing_key") {
    return (
      `Hi — the Gateward exchange room link${refPart} appears incomplete because the secret key after "#" was cut off. ` +
      `Could you please resend the full room link?`
    );
  }
  return (
    `Hi — this Gateward exchange room${refPart} is no longer available (it may have expired or been closed). ` +
    `Could you please share a new room link?`
  );
}
