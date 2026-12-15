import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

describe("Gateward public SEO metadata routes", () => {
  it("disallows private workspace, operator, API, and recipient token routes in robots.txt", () => {
    const config = robots();
    const rules = Array.isArray(config.rules) ? config.rules[0] : config.rules;
    expect(rules?.userAgent).toBe("*");
    expect(rules?.allow).toBe("/");

    const disallow = Array.isArray(rules?.disallow) ? rules.disallow : [];
    expect(disallow).toContain("/app");
    expect(disallow).toContain("/app/");
    expect(disallow).toContain("/operator");
    expect(disallow).toContain("/operator/");
    expect(disallow).toContain("/api/");
    expect(disallow).toContain("/d/");
    expect(disallow).toContain("/u/");
    expect(disallow).toContain("/r/");
    expect(config.sitemap).toMatch(/\/sitemap\.xml$/);
  });

  it("includes core public, compare, contact, product, and solution routes in sitemap.xml", () => {
    const entries = sitemap();
    const urls = entries.map((entry) => new URL(entry.url).pathname);

    for (const expectedPath of [
      "/",
      "/how-it-works",
      "/pricing",
      "/security",
      "/verify",
      "/compare",
      "/compare/email",
      "/compare/cloud-drives",
      "/compare/client-portals",
      "/contact",
      "/feedback",
      "/about",
      "/changelog",
      "/help",
      "/docs",
      "/product/send",
      "/product/dropboxes",
      "/product/rooms",
      "/product/matters",
      "/solutions",
      "/solutions/accounting",
      "/solutions/legal",
      "/solutions/agencies",
      "/solutions/it-security",
    ]) {
      expect(urls).toContain(expectedPath);
    }
  });
});
