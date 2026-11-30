export const CRISP_LIGHT_TOKENS = {
  canvas: "#f7f9fc",
  surface: "#ffffff",
  surfaceSubtle: "#f3f6fa",
  elevated: "#eef2f7",
  fg: "#0a2540",
  fgSecondary: "#425466",
  muted: "#526075",
  accent: "#4f46e5",
  accentHover: "#4338ca",
  accentSoft: "#eef2ff",
  accentFg: "#ffffff",
  successFg: "#047857",
  successSoft: "#ecfdf5",
  warningFg: "#b45309",
  warningSoft: "#fffbeb",
  dangerFg: "#be123c",
  dangerSoft: "#fff1f2",
  infoFg: "#1d4ed8",
  infoSoft: "#eff6ff",
} as const;

export function parseHexColor(hex: string): [number, number, number] {
  const normalized = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error(`Invalid 6-digit hex color: ${hex}`);
  }
  const value = Number.parseInt(normalized, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function linearizeChannel(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * Computes WCAG 2.1 relative luminance in [0, 1] for an sRGB hex color.
 */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

/**
 * Computes the WCAG 2.1 contrast ratio (1.0 to 21.0) between two hex colors.
 */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Returns true if the foreground/background pair satisfies WCAG AA
 * (4.5:1 for normal text, 3.0:1 for large text or UI components).
 */
export function meetsWcagAA(
  fgHex: string,
  bgHex: string,
  level: "normal" | "large" = "normal",
): boolean {
  const threshold = level === "large" ? 3.0 : 4.5;
  return contrastRatio(fgHex, bgHex) >= threshold;
}
