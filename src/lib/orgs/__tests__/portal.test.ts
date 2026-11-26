import { describe, expect, it } from "vitest";
import {
  parsePortalLaunchTarget,
  portalSlugSchema,
  updateOrgPortalSchema,
} from "@/lib/orgs/portal";

describe("Branded Firm Portal validation & safe launcher", () => {
  it("validates portal slugs and rejects reserved route segments", () => {
    expect(portalSlugSchema.parse("  Acme-CPA-2026  ")).toBe("acme-cpa-2026");

    for (const bad of ["_tenant", "api", "login", "app", "a", "bad slug!", "x_y"]) {
      expect(portalSlugSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("sanitizes portal headline/description and rejects control chars", () => {
    const parsed = updateOrgPortalSchema.parse({
      portal_enabled: true,
      portal_slug: "sterling-llp",
      portal_headline: "   Encrypted Client Desk   ",
      portal_description: "   ",
    });
    expect(parsed.portal_enabled).toBe(true);
    expect(parsed.portal_slug).toBe("sterling-llp");
    expect(parsed.portal_headline).toBe("Encrypted Client Desk");
    expect(parsed.portal_description).toBeNull();

    expect(
      updateOrgPortalSchema.safeParse({ portal_headline: "bad\x07title" }).success,
    ).toBe(false);
  });

  it("restricts portal launcher strictly to same-origin /d/ or /r/ paths with #fragment", () => {
    const id = "11111111-1111-4111-8111-111111111111";

    expect(parsePortalLaunchTarget(`/d/${id}#keyPart123`)).toBe(
      `/d/${id}#keyPart123`,
    );
    expect(parsePortalLaunchTarget(`/r/${id}#roomKey`)).toBe(
      `/r/${id}#roomKey`,
    );
    expect(
      parsePortalLaunchTarget(`https://vault.acmecpa.com/d/${id}#frag`),
    ).toBe(`/d/${id}#frag`);
    expect(parsePortalLaunchTarget(`${id}#bareFrag`, "transfer")).toBe(
      `/d/${id}#bareFrag`,
    );
    expect(parsePortalLaunchTarget(`${id}`, "room")).toBe(`/r/${id}`);

    // Open-redirect and XSS attempts must be rejected cleanly.
    for (const unsafe of [
      "https://evil.example/phish",
      `//evil.example/d/${id}`,
      "javascript:alert(1)",
      "/login",
      "/app/settings",
      `/u/${id}`,
      `https://portal.example/d/not-a-uuid`,
      `/d/${id}\nLocation: https://evil.example`,
    ]) {
      expect(parsePortalLaunchTarget(unsafe)).toBeNull();
    }
  });
});
