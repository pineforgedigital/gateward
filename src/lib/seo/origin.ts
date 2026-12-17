export const DEFAULT_CANONICAL_ORIGIN = "https://gateward.dev";

export function resolveCanonicalOrigin(): string {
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

export function resolveCanonicalUrl(
  pathname: string | null | undefined,
): string {
  const origin = resolveCanonicalOrigin();
  const rawPath = (pathname ?? "").trim().split(/[?#]/, 1)[0] ?? "";
  const collapsed = rawPath.replace(/\/{2,}/g, "/");
  const withLeading = collapsed.startsWith("/") ? collapsed : `/${collapsed}`;
  const normalized =
    withLeading.length > 1 ? withLeading.replace(/\/+$/, "") : "/";
  return `${origin}${normalized}`;
}
