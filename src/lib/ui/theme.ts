export const THEME_COOKIE_NAME = "gw_theme";
export const SIDEBAR_COOKIE_NAME = "gw_sidebar";

export type ThemePreference = "dark" | "light" | "system";
export type SidebarPreference = "expanded" | "collapsed";

const ONE_YEAR_SECONDS = 31_536_000;

/**
 * Safely normalizes an incoming cookie value into a valid ThemePreference,
 * defaulting dark-first ("dark") when absent or unrecognized.
 */
export function parseThemePreference(
  value: string | undefined | null,
): ThemePreference {
  if (!value) return "dark";
  const normalized = value.trim().toLowerCase();
  if (normalized === "dark" || normalized === "light" || normalized === "system") {
    return normalized;
  }
  return "dark";
}

/**
 * Safely normalizes an incoming cookie value into a valid SidebarPreference,
 * defaulting to "expanded" when absent or unrecognized.
 */
export function parseSidebarPreference(
  value: string | undefined | null,
): SidebarPreference {
  if (!value) return "expanded";
  const normalized = value.trim().toLowerCase();
  if (normalized === "expanded" || normalized === "collapsed") {
    return normalized;
  }
  return "expanded";
}

/**
 * Serializes a non-sensitive UI preference cookie string for browser storage.
 */
export function buildPreferenceCookieString(
  name: string,
  value: string,
  isHttps: boolean,
): string {
  return `${name}=${value}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${isHttps ? "; Secure" : ""}`;
}
