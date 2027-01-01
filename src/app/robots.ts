import type { MetadataRoute } from "next";
import { resolveCanonicalOrigin } from "@/lib/seo/origin";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/app", "/app/", "/operator", "/operator/", "/api/", "/d/", "/u/", "/r/", "/p/"],
    },
    sitemap: `${resolveCanonicalOrigin()}/sitemap.xml`,
  };
}
