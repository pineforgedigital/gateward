import { describe, expect, it } from "vitest";
import {
  buildPreferenceCookieString,
  parseSidebarPreference,
  parseThemePreference,
} from "@/lib/ui/theme";

describe("UI theme & sidebar preference helpers", () => {
  it("parses valid theme preferences case-insensitively and defaults to dark", () => {
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("system")).toBe("system");
    expect(parseThemePreference("  LIGHT  ")).toBe("light");
    expect(parseThemePreference("System")).toBe("system");

    expect(parseThemePreference(undefined)).toBe("dark");
    expect(parseThemePreference(null)).toBe("dark");
    expect(parseThemePreference("")).toBe("dark");
    expect(parseThemePreference("neon-hacker")).toBe("dark");
  });

  it("parses valid sidebar preferences and defaults to expanded", () => {
    expect(parseSidebarPreference("expanded")).toBe("expanded");
    expect(parseSidebarPreference("collapsed")).toBe("collapsed");
    expect(parseSidebarPreference("  COLLAPSED ")).toBe("collapsed");

    expect(parseSidebarPreference(undefined)).toBe("expanded");
    expect(parseSidebarPreference(null)).toBe("expanded");
    expect(parseSidebarPreference("")).toBe("expanded");
    expect(parseSidebarPreference("hidden")).toBe("expanded");
  });

  it("builds SameSite=Lax preference cookies with conditional Secure flag", () => {
    expect(buildPreferenceCookieString("gw_theme", "light", false)).toBe(
      "gw_theme=light; Path=/; Max-Age=31536000; SameSite=Lax",
    );
    expect(buildPreferenceCookieString("gw_sidebar", "collapsed", true)).toBe(
      "gw_sidebar=collapsed; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
    );
  });
});
