import { describe, expect, it } from "vitest";
import {
  buildBrandAccentCss,
  MAX_BRAND_LOGO_BYTES,
  sanitizeBrandAccentHex,
  updateBrandingSchema,
  validateBrandLogoDataUri,
} from "@/lib/settings/branding";

function makePngDataUri(extraBytes = 4): string {
  const bytes = new Uint8Array(8 + extraBytes);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
}

function makeJpegDataUri(): string {
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
}

function makeWebpDataUri(): string {
  const bytes = new Uint8Array(16);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  return `data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`;
}

describe("B2B branding validation & CSP helpers", () => {
  it("accepts valid PNG, JPEG, and WebP base64 data URIs", () => {
    expect(validateBrandLogoDataUri(makePngDataUri()).ok).toBe(true);
    expect(validateBrandLogoDataUri(makeJpegDataUri()).ok).toBe(true);
    expect(validateBrandLogoDataUri(makeWebpDataUri()).ok).toBe(true);
  });

  it("rejects SVG data URIs, javascript URLs, external HTTP URLs, spoofed magic bytes, and oversized logos", () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg onload=alert(1)/>").toString("base64")}`;
    expect(validateBrandLogoDataUri(svg).ok).toBe(false);
    expect(validateBrandLogoDataUri("javascript:alert(1)").ok).toBe(false);
    expect(validateBrandLogoDataUri("https://evil.example/tracker.png").ok).toBe(false);

    const fakePng = `data:image/png;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`;
    expect(validateBrandLogoDataUri(fakePng).ok).toBe(false);

    const oversized = makePngDataUri(MAX_BRAND_LOGO_BYTES);
    expect(validateBrandLogoDataUri(oversized).ok).toBe(false);
  });

  it("validates and normalizes #RRGGBB accent colors and builds safe CSS rules", () => {
    expect(sanitizeBrandAccentHex("#0f766e")).toBe("#0F766E");
    expect(sanitizeBrandAccentHex("#fff")).toBeNull();
    expect(sanitizeBrandAccentHex("red")).toBeNull();
    expect(sanitizeBrandAccentHex("#0F766E; } body { display: none;")).toBeNull();

    expect(buildBrandAccentCss("#0f766e", ":root")).toBe(
      ":root { --brand-accent: #0F766E; --color-accent: #0F766E; --brand-accent-hover: #0D6861; --color-accent-hover: #0D6861; --brand-accent-fg: #FFFFFF; --color-accent-fg: #FFFFFF; }",
    );
    expect(buildBrandAccentCss("#0f766e", ".brand-preview-scope")).toBe(
      ".brand-preview-scope { --brand-accent: #0F766E; --color-accent: #0F766E; --brand-accent-hover: #0D6861; --color-accent-hover: #0D6861; --brand-accent-fg: #FFFFFF; --color-accent-fg: #FFFFFF; }",
    );
    expect(buildBrandAccentCss("#FACC15", ":root")).toContain(
      "--brand-accent-fg: #0A2540; --color-accent-fg: #0A2540;",
    );
    expect(buildBrandAccentCss("invalid", ":root")).toBeNull();
  });

  it("validates full and partial branding update payloads", () => {
    const valid = updateBrandingSchema.parse({
      org_name: "  Acme Advisory  ",
      brand_accent_hex: "#0f766e",
      brand_logo_url: makePngDataUri(),
    });
    expect(valid.org_name).toBe("Acme Advisory");
    expect(valid.brand_accent_hex).toBe("#0F766E");
    expect(valid.brand_logo_url).toBe(makePngDataUri());

    const cleared = updateBrandingSchema.parse({
      org_name: "   ",
      brand_accent_hex: "",
      brand_logo_url: null,
    });
    expect(cleared).toEqual({
      org_name: null,
      brand_accent_hex: null,
      brand_logo_url: null,
    });

    expect(
      updateBrandingSchema.safeParse({
        org_name: "A".repeat(81),
      }).success,
    ).toBe(false);

    expect(
      updateBrandingSchema.safeParse({
        org_name: "Bad\u0000Org",
      }).success,
    ).toBe(false);
  });
});
