export type SessionDeviceKind = "desktop" | "mobile" | "cli" | "unknown";

export interface FormattedSessionDevice {
  readonly label: string;
  readonly deviceKind: SessionDeviceKind;
}

/**
 * Formats coarse stored `Browser / OS` family strings into friendly labels
 * for the Settings sessions list.
 */
export function formatSessionDeviceLabel(
  userAgentFamily: string | null | undefined,
): FormattedSessionDevice {
  const raw = userAgentFamily?.trim() ?? "";
  if (!raw || raw.toLowerCase() === "unknown client") {
    return { label: "Unknown device", deviceKind: "unknown" };
  }

  const parts = raw.split("/").map((p) => p.trim());
  if (parts[0]?.toUpperCase() === "CLI") {
    const osPart = parts[2] ?? parts[1];
    const hasKnownOs = osPart && osPart !== "Unknown OS";
    return {
      label: hasKnownOs ? `CLI / API on ${osPart}` : "CLI / API client",
      deviceKind: "cli",
    };
  }

  const browser = parts[0] || "Browser";
  const os = parts[1] || "Unknown OS";
  const isMobile = os === "iOS" || os === "Android";
  if (os === "Unknown OS") {
    return {
      label: browser === "Browser" ? "Web browser" : browser,
      deviceKind: "desktop",
    };
  }

  return {
    label: `${browser} on ${os}`,
    deviceKind: isMobile ? "mobile" : "desktop",
  };
}

/**
 * Formats an ISO timestamp relative to `nowMs` for active session recency display.
 */
export function formatRelativeLastActive(
  isoDate: string,
  nowMs: number = Date.now(),
): string {
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) {
    return "Recently";
  }

  const diffSeconds = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSeconds < 60) {
    return "Active now";
  }
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) {
    return `${diffDays}d ago`;
  }
  return new Date(ts).toLocaleDateString();
}
