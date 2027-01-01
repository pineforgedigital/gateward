import type { Metadata } from "next";
import { resolveCanonicalOrigin, resolveCanonicalUrl } from "@/lib/seo/origin";

export const SITE_NAME = "Gateward";
export const DEFAULT_OG_IMAGE_ALT =
  "Gateward | Send and Collect Sensitive Client Files Privately";

export function resolveDefaultOgImageUrl(): string {
  return `${resolveCanonicalOrigin()}/opengraph-image`;
}

export interface PublicMetadataInput {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly ogTitle?: string;
  readonly ogDescription?: string;
  readonly noIndex?: boolean;
}

/**
 * Builds complete, consistent SEO, canonical, Open Graph, and Twitter Card
 * metadata for public Gateward pages.
 */
export function buildPublicMetadata(input: PublicMetadataInput): Metadata {
  const canonical = resolveCanonicalUrl(input.path);
  const ogTitle = input.ogTitle ?? input.title;
  const ogDescription = input.ogDescription ?? input.description;
  const ogImageUrl = resolveDefaultOgImageUrl();

  return {
    title: input.title,
    description: input.description,
    alternates: {
      canonical,
    },
    openGraph: {
      title: ogTitle,
      description: ogDescription,
      url: canonical,
      siteName: SITE_NAME,
      locale: "en_US",
      type: "website",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: DEFAULT_OG_IMAGE_ALT,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle,
      description: ogDescription,
      images: [ogImageUrl],
    },
    ...(input.noIndex ? { robots: { index: false, follow: false } } : {}),
  };
}

/**
 * Builds a structured JSON-LD @graph describing Pineforge Digital LLC,
 * the Gateward website, and the Gateward web application.
 * Escapes `<` as `\u003c` for safe inline `<script type="application/ld+json">` embedding.
 */
export function buildHomepageJsonLd(origin: string): string {
  const baseUrl = origin.replace(/\/+$/, "");
  const payload = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${baseUrl}/#organization`,
        name: "Pineforge Digital LLC",
        url: baseUrl,
        brand: {
          "@type": "Brand",
          name: SITE_NAME,
        },
      },
      {
        "@type": "WebSite",
        "@id": `${baseUrl}/#website`,
        name: SITE_NAME,
        url: baseUrl,
        publisher: {
          "@id": `${baseUrl}/#organization`,
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${baseUrl}/#application`,
        name: SITE_NAME,
        url: baseUrl,
        applicationCategory: "SecurityApplication",
        operatingSystem: "Web",
        description:
          "Zero-knowledge, browser-encrypted ephemeral file transfers, client File Requests, and temporary Client Rooms that auto-delete on schedule.",
        publisher: {
          "@id": `${baseUrl}/#organization`,
        },
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
          description: "Free Open Beta with full browser-side encryption.",
        },
      },
    ],
  };

  return JSON.stringify(payload).replace(/</g, "\\u003c");
}
