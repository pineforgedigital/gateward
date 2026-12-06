import type { MetadataRoute } from "next";

const DEFAULT_CANONICAL_ORIGIN = "https://gateward.dev";

function resolveCanonicalOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return DEFAULT_CANONICAL_ORIGIN;
  try {
    const parsed = new URL(raw);
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "0.0.0.0" ||
      hostname === "::1"
    ) {
      return DEFAULT_CANONICAL_ORIGIN;
    }
    return parsed.origin.replace(/\/+$/, "");
  } catch {
    return DEFAULT_CANONICAL_ORIGIN;
  }
}

const PUBLIC_SITEMAP_ROUTES: readonly {
  readonly path: string;
  readonly changeFrequency: "weekly" | "monthly";
  readonly priority: number;
}[] = [
  { path: "/", changeFrequency: "weekly", priority: 1.0 },
  { path: "/how-it-works", changeFrequency: "monthly", priority: 0.9 },
  { path: "/product/send", changeFrequency: "monthly", priority: 0.9 },
  { path: "/product/dropboxes", changeFrequency: "monthly", priority: 0.9 },
  { path: "/product/rooms", changeFrequency: "monthly", priority: 0.9 },
  { path: "/product/matters", changeFrequency: "monthly", priority: 0.9 },
  { path: "/solutions", changeFrequency: "monthly", priority: 0.8 },
  { path: "/solutions/accounting", changeFrequency: "monthly", priority: 0.8 },
  { path: "/solutions/legal", changeFrequency: "monthly", priority: 0.8 },
  { path: "/solutions/agencies", changeFrequency: "monthly", priority: 0.8 },
  { path: "/solutions/it-security", changeFrequency: "monthly", priority: 0.8 },
  { path: "/compare/email", changeFrequency: "monthly", priority: 0.7 },
  { path: "/compare/cloud-drives", changeFrequency: "monthly", priority: 0.7 },
  { path: "/compare/client-portals", changeFrequency: "monthly", priority: 0.7 },
  { path: "/help", changeFrequency: "monthly", priority: 0.8 },
  { path: "/docs", changeFrequency: "monthly", priority: 0.8 },
  { path: "/about", changeFrequency: "monthly", priority: 0.6 },
  { path: "/changelog", changeFrequency: "weekly", priority: 0.6 },
  { path: "/pricing", changeFrequency: "weekly", priority: 0.8 },
  { path: "/security", changeFrequency: "monthly", priority: 0.8 },
  { path: "/verify", changeFrequency: "monthly", priority: 0.8 },
  { path: "/status", changeFrequency: "weekly", priority: 0.7 },
  { path: "/report", changeFrequency: "monthly", priority: 0.5 },
  { path: "/legal/terms", changeFrequency: "monthly", priority: 0.3 },
  { path: "/legal/privacy", changeFrequency: "monthly", priority: 0.3 },
  { path: "/legal/acceptable-use", changeFrequency: "monthly", priority: 0.3 },
  { path: "/legal/dpa", changeFrequency: "monthly", priority: 0.3 },
  { path: "/legal/refunds", changeFrequency: "monthly", priority: 0.3 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = resolveCanonicalOrigin();
  const lastModified = new Date();

  return PUBLIC_SITEMAP_ROUTES.map((route) => ({
    url: `${origin}${route.path}`,
    lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
