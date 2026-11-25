import { describe, expect, it } from "vitest";
import {
  buildPreferenceCookieString,
  parseSidebarPreference,
  SIDEBAR_COOKIE_NAME,
} from "@/lib/ui/theme";

describe("UI sidebar preference helpers", () => {
  it("parses valid sidebar preferences and defaults to expanded", () => {
    expect(SIDEBAR_COOKIE_NAME).toBe("gw_sidebar");
    expect(parseSidebarPreference("expanded")).toBe("expanded");
    expect(parseSidebarPreference("collapsed")).toBe("collapsed");
    expect(parseSidebarPreference("  COLLAPSED ")).toBe("collapsed");

    expect(parseSidebarPreference(undefined)).toBe("expanded");
    expect(parseSidebarPreference(null)).toBe("expanded");
    expect(parseSidebarPreference("")).toBe("expanded");
    expect(parseSidebarPreference("hidden")).toBe("expanded");
  });

  it("builds SameSite=Lax preference cookies with conditional Secure flag", () => {
    expect(buildPreferenceCookieString("gw_sidebar", "expanded", false)).toBe(
      "gw_sidebar=expanded; Path=/; Max-Age=31536000; SameSite=Lax",
    );
    expect(buildPreferenceCookieString("gw_sidebar", "collapsed", true)).toBe(
      "gw_sidebar=collapsed; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
    );
  });
});
