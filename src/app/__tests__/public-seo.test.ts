import { describe, expect, it } from "vitest";
import { metadata as loginMetadata } from "@/app/(auth)/login/page";
import { metadata as recoveryMetadata } from "@/app/(auth)/recovery/page";
import { metadata as resetPasswordMetadata } from "@/app/(auth)/reset-password/page";
import { metadata as signupMetadata } from "@/app/(auth)/signup/page";
import { metadata as verifyEmailMetadata } from "@/app/(auth)/verify-email/page";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { resolveCanonicalUrl } from "@/lib/seo/origin";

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

  it("normalizes self-referencing canonical URLs without query strings or trailing slashes", () => {
    const prevUrl = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = "https://gateward.dev";

    try {
      expect(resolveCanonicalUrl("/")).toBe("https://gateward.dev/");
      expect(resolveCanonicalUrl("/pricing/")).toBe("https://gateward.dev/pricing");
      expect(resolveCanonicalUrl("/product/send?utm_source=test#top")).toBe(
        "https://gateward.dev/product/send",
      );
      expect(resolveCanonicalUrl(null)).toBe("https://gateward.dev/");
    } finally {
      if (prevUrl === undefined) {
        delete process.env.NEXT_PUBLIC_APP_URL;
      } else {
        process.env.NEXT_PUBLIC_APP_URL = prevUrl;
      }
    }
  });

  it("marks auth utility pages noindex while keeping canonical URLs on login and signup", () => {
    expect(loginMetadata.alternates?.canonical).toBe("/login");
    expect(signupMetadata.alternates?.canonical).toBe("/signup");

    for (const meta of [
      resetPasswordMetadata,
      recoveryMetadata,
      verifyEmailMetadata,
    ]) {
      expect(meta.robots).toEqual({ index: false, follow: false });
    }
  });
});
