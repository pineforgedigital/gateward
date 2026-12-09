import { z } from "zod";

export const MAX_ORG_NAME_LENGTH = 80;
export const MAX_BRAND_LOGO_BYTES = 128 * 1024; // 128 KiB decoded raster cap
export const DEFAULT_BRAND_ACCENT_HEX = "#4F46E5";
export const ALLOWED_LOGO_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export const BRAND_ACCENT_HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;

const DATA_URI_LOGO_REGEX =
  /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export interface BrandingConfig {
  orgName: string | null;
  brandLogoUrl: string | null;
  brandAccentHex: string | null;
}

export type BrandLogoValidationResult =
  | { ok: true; mime: string; byteLength: number }
  | { ok: false; error: string };

function decodeStandardBase64(base64Payload: string): Uint8Array | null {
  try {
    if (typeof Buffer !== "undefined") {
      const buf = Buffer.from(base64Payload, "base64");
      if (buf.byteLength === 0) {
        return null;
      }
      return new Uint8Array(buf);
    }

    const binary = globalThis.atob(base64Payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function hasValidMagicBytes(mime: string, bytes: Uint8Array): boolean {
  if (mime === "image/png") {
    return (
      bytes.byteLength >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }

  if (mime === "image/jpeg") {
    return (
      bytes.byteLength >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }

  if (mime === "image/webp") {
    return (
      bytes.byteLength >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }

  return false;
}

/**
 * Validates that a brand logo is a base64 PNG/JPEG/WebP data URI within 128 KiB
 * and matches authentic image magic bytes (blocking SVGs, external URLs, and scripts).
 */
export function validateBrandLogoDataUri(
  dataUri: string,
): BrandLogoValidationResult {
  const match = DATA_URI_LOGO_REGEX.exec(dataUri);
  if (!match) {
    return {
      ok: false,
      error:
        "Logo must be a base64 data URI for PNG, JPEG, or WebP (SVGs and external URLs are disallowed).",
    };
  }

  const mime = match[1]!;
  const base64Payload = match[2]!;
  const bytes = decodeStandardBase64(base64Payload);

  if (!bytes || bytes.byteLength === 0) {
    return { ok: false, error: "Logo image data is empty or invalid base64." };
  }

  if (bytes.byteLength > MAX_BRAND_LOGO_BYTES) {
    return {
      ok: false,
      error: `Logo must be ${MAX_BRAND_LOGO_BYTES / 1024} KiB or smaller after decoding.`,
    };
  }

  if (!hasValidMagicBytes(mime, bytes)) {
    return {
      ok: false,
      error: "Logo bytes do not match the declared PNG, JPEG, or WebP format.",
    };
  }

  return { ok: true, mime, byteLength: bytes.byteLength };
}

/**
 * Normalizes a `#RRGGBB` hex string to uppercase, or returns `null` if invalid/empty.
 */
export function sanitizeBrandAccentHex(
  value: string | null | undefined,
): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!BRAND_ACCENT_HEX_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed.toUpperCase();
}

function srgbChannelToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

const DARK_ACCENT_FG_HEX = "#0A2540";
const DARK_ACCENT_FG_LUMINANCE = relativeLuminance(0x0a, 0x25, 0x40);

function resolveAccentPalette(safeHex: string): {
  fgHex: string;
  hoverHex: string;
} {
  const r = Number.parseInt(safeHex.slice(1, 3), 16);
  const g = Number.parseInt(safeHex.slice(3, 5), 16);
  const b = Number.parseInt(safeHex.slice(5, 7), 16);

  const lum = relativeLuminance(r, g, b);
  const whiteContrast = 1.05 / (lum + 0.05);
  const darkContrast = (lum + 0.05) / (DARK_ACCENT_FG_LUMINANCE + 0.05);
  const fgHex =
    whiteContrast < 4.5 && darkContrast > whiteContrast
      ? DARK_ACCENT_FG_HEX
      : "#FFFFFF";

  const darken = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 0.88)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  const hoverHex = `#${darken(r)}${darken(g)}${darken(b)}`;

  return { fgHex, hoverHex };
}

/**
 * Emits a strictly validated CSS rule setting `--brand-accent` and `--color-accent`
 * (alongside readable foreground and darkened hover variables) for insertion
 * into a nonce-tagged `<style nonce={nonce}>` element.
 */
export function buildBrandAccentCss(
  hex: string | null | undefined,
  selector: ":root" | ".brand-preview-scope" = ":root",
): string | null {
  const safeHex = sanitizeBrandAccentHex(hex);
  if (!safeHex) {
    return null;
  }
  if (selector !== ":root" && selector !== ".brand-preview-scope") {
    return null;
  }
  const { fgHex, hoverHex } = resolveAccentPalette(safeHex);
  return `${selector} { --brand-accent: ${safeHex}; --color-accent: ${safeHex}; --brand-accent-hover: ${hoverHex}; --color-accent-hover: ${hoverHex}; --brand-accent-fg: ${fgHex}; --color-accent-fg: ${fgHex}; }`;
}

/**
 * Sanitizes persisted DB branding columns on read as defense-in-depth before rendering.
 */
export function sanitizeStoredBranding(row: {
  org_name: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
}): BrandingConfig {
  const trimmedOrg = row.org_name?.trim() ?? "";
  const orgName =
    trimmedOrg.length > 0 &&
    trimmedOrg.length <= MAX_ORG_NAME_LENGTH &&
    !/[\u0000-\u001F\u007F]/.test(trimmedOrg)
      ? trimmedOrg
      : null;

  const brandAccentHex = sanitizeBrandAccentHex(row.brand_accent_hex);

  let brandLogoUrl: string | null = null;
  if (row.brand_logo_url) {
    const check = validateBrandLogoDataUri(row.brand_logo_url);
    if (check.ok) {
      brandLogoUrl = row.brand_logo_url;
    }
  }

  return {
    orgName,
    brandLogoUrl,
    brandAccentHex,
  };
}

export const updateBrandingSchema = z.object({
  org_name: z
    .string()
    .trim()
    .max(
      MAX_ORG_NAME_LENGTH,
      `Organization name must be ${MAX_ORG_NAME_LENGTH} characters or fewer.`,
    )
    .refine(
      (v) => !/[\u0000-\u001F\u007F]/.test(v),
      "Organization name contains invalid control characters.",
    )
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  brand_accent_hex: z
    .string()
    .trim()
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .refine(
      (v) => v === null || BRAND_ACCENT_HEX_REGEX.test(v),
      "Accent color must use strict #RRGGBB hex format.",
    )
    .transform((v) => (v === null ? null : v.toUpperCase()))
    .optional(),
  brand_logo_url: z
    .string()
    .trim()
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .superRefine((v, ctx) => {
      if (v === null) return;
      const check = validateBrandLogoDataUri(v);
      if (!check.ok) {
        ctx.addIssue({
          code: "custom",
          message: check.error,
        });
      }
    })
    .optional(),
});
