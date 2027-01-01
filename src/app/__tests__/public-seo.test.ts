import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { metadata as loginMetadata } from "@/app/(auth)/login/page";
import { metadata as recoveryMetadata } from "@/app/(auth)/recovery/page";
import { metadata as resetPasswordMetadata } from "@/app/(auth)/reset-password/page";
import { metadata as signupMetadata } from "@/app/(auth)/signup/page";
import { metadata as verifyEmailMetadata } from "@/app/(auth)/verify-email/page";
import { metadata as appLayoutMetadata } from "@/app/app/layout";
import { metadata as revealMetadata } from "@/app/d/[id]/page";
import manifest from "@/app/manifest";
import { metadata as roomMetadata } from "@/app/r/[id]/page";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { metadata as dropboxMetadata } from "@/app/u/[id]/page";
import { buildLlmsFullTxt, buildLlmsTxt } from "@/lib/seo/llms";
import { buildHomepageJsonLd, buildPublicMetadata } from "@/lib/seo/metadata";
import { resolveCanonicalUrl } from "@/lib/seo/origin";

function collectPublicPageFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectPublicPageFiles(full));
    } else if (entry.name === "page.tsx") {
      results.push(full);
    }
  }
  return results;
}

describe("Gateward public SEO metadata routes", () => {
  it("disallows private workspace, operator, API, and recipient/portal routes in robots.txt", () => {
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
    expect(disallow).toContain("/p/");
    expect(config.sitemap).toMatch(/\/sitemap\.xml$/);
  });

  it("maintains 1:1 parity between src/app/(public) pages and sitemap.xml and uses buildPublicMetadata", () => {
    const publicRoot = path.join(process.cwd(), "src", "app", "(public)");
    const pageFiles = collectPublicPageFiles(publicRoot);
    const diskPaths = pageFiles
      .map((file) => {
        const rel = path
          .relative(publicRoot, path.dirname(file))
          .split(path.sep)
          .join("/");
        return rel ? `/${rel}` : "/";
      })
      .sort();

    const sitemapPaths = sitemap()
      .map((entry) => new URL(entry.url).pathname)
      .sort();

    expect(sitemapPaths).toEqual(diskPaths);

    for (const file of pageFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `${file} must use buildPublicMetadata`).toContain(
        "buildPublicMetadata",
      );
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

  it("builds complete Open Graph, Twitter, and canonical fields via buildPublicMetadata", () => {
    const meta = buildPublicMetadata({
      path: "/security",
      title: "Security & Threat Model | Gateward",
      description: "Technical breakdown of Gateward cryptography.",
    });
    expect(meta.alternates?.canonical).toBe("https://gateward.dev/security");
    expect(meta.openGraph).toMatchObject({
      title: "Security & Threat Model | Gateward",
      description: "Technical breakdown of Gateward cryptography.",
      url: "https://gateward.dev/security",
      siteName: "Gateward",
      locale: "en_US",
      type: "website",
      images: [
        expect.objectContaining({
          url: "https://gateward.dev/opengraph-image",
          width: 1200,
          height: 630,
        }),
      ],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Security & Threat Model | Gateward",
      description: "Technical breakdown of Gateward cryptography.",
      images: ["https://gateward.dev/opengraph-image"],
    });
  });

  it("generates valid llms.txt, llms-full.txt, homepage JSON-LD, and web manifest", () => {
    const origin = "https://gateward.dev";
    const llms = buildLlmsTxt(origin);
    const llmsFull = buildLlmsFullTxt(origin);

    expect(llms).toContain("# Gateward");
    expect(llms).toContain(`${origin}/llms-full.txt`);
    expect(llms).toContain(`${origin}/security`);
    expect(llms).toContain("NOT a password manager");
    expect(llmsFull).toContain("AES-256-GCM");
    expect(llmsFull).toContain("not HIPAA-certified");
    expect(llms).not.toMatch(/HIPAA compliant/i);
    expect(llmsFull).not.toMatch(/HIPAA compliant/i);

    const jsonLdRaw = buildHomepageJsonLd(origin);
    expect(jsonLdRaw).not.toContain("<");
    const parsed = JSON.parse(jsonLdRaw) as {
      "@context": string;
      "@graph": Array<{ "@type": string }>;
    };
    expect(parsed["@context"]).toBe("https://schema.org");
    const types = parsed["@graph"].map((node) => node["@type"]);
    expect(types).toContain("Organization");
    expect(types).toContain("WebSite");
    expect(types).toContain("SoftwareApplication");

    const webManifest = manifest();
    expect(webManifest.name).toBe("Gateward");
    expect(webManifest.theme_color).toBe("#4F46E5");
    expect(webManifest.background_color).toBe("#F7F9FC");
    expect(webManifest.icons?.[0]?.src).toBe("/icon.svg");
  });

  it("marks auth utility, workspace, and guest token routes noindex", () => {
    expect(loginMetadata.alternates?.canonical).toBe("/login");
    expect(signupMetadata.alternates?.canonical).toBe("/signup");

    for (const meta of [
      resetPasswordMetadata,
      recoveryMetadata,
      verifyEmailMetadata,
      appLayoutMetadata,
      revealMetadata,
      dropboxMetadata,
      roomMetadata,
    ]) {
      expect(meta.robots).toEqual({ index: false, follow: false });
    }
  });
});
