export const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_IMAGE_PREVIEW_BYTES = 25 * 1024 * 1024; // 25 MiB
export const MAX_PDF_PREVIEW_BYTES = 50 * 1024 * 1024; // 50 MiB

export type CanonicalImageMime =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/gif";

export type PreviewClassification =
  | {
      kind: "text";
      canonicalMimeType: "text/plain;charset=utf-8";
      label: string;
    }
  | {
      kind: "image";
      canonicalMimeType: CanonicalImageMime;
      label: string;
    }
  | {
      kind: "pdf";
      canonicalMimeType: "application/pdf";
      label: string;
    }
  | {
      kind: "unsupported";
      canonicalMimeType: "application/octet-stream";
      reason: string;
    };

const BLOCKED_ACTIVE_EXTENSIONS = new Set([
  ".svg",
  ".svgz",
  ".html",
  ".htm",
  ".xhtml",
  ".mhtml",
  ".swf",
  ".exe",
  ".dll",
  ".msi",
  ".bat",
  ".cmd",
]);

const BLOCKED_ACTIVE_MIMES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "application/x-msdownload",
]);

const TEXT_EXTENSIONS = new Set([
  ".txt",
  ".env",
  ".json",
  ".md",
  ".markdown",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".conf",
  ".cfg",
  ".log",
  ".csv",
  ".tsv",
  ".sql",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".sh",
  ".bash",
  ".zsh",
  ".css",
  ".dockerfile",
  ".gitignore",
  ".properties",
  ".xml",
  ".tf",
  ".hcl",
]);

const TEXT_BASENAMES = new Set([
  "dockerfile",
  "makefile",
  ".env",
  ".env.local",
  ".env.example",
  ".env.production",
  ".env.development",
  ".gitignore",
]);

const TEXT_MIMES = new Set([
  "text/plain",
  "application/json",
  "text/markdown",
  "text/csv",
  "text/yaml",
  "application/x-yaml",
  "application/xml",
  "text/xml",
]);

const IMAGE_EXTENSIONS: Record<string, CanonicalImageMime> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const CANONICAL_IMAGE_MIMES = new Set<CanonicalImageMime>([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

function getLowerExtension(filename: string): string {
  const lower = filename.trim().toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "";
  return lower.slice(dot);
}

function readLeadingBytes(
  slices: readonly Uint8Array[],
  maxBytes: number,
): Uint8Array {
  const out = new Uint8Array(maxBytes);
  let written = 0;
  for (const slice of slices) {
    if (written >= maxBytes) break;
    const take = Math.min(slice.byteLength, maxBytes - written);
    out.set(slice.subarray(0, take), written);
    written += take;
  }
  return out.subarray(0, written);
}

function detectMagicImageMime(head: Uint8Array): CanonicalImageMime | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    head.byteLength >= 8 &&
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47 &&
    head[4] === 0x0d &&
    head[5] === 0x0a &&
    head[6] === 0x1a &&
    head[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (
    head.byteLength >= 3 &&
    head[0] === 0xff &&
    head[1] === 0xd8 &&
    head[2] === 0xff
  ) {
    return "image/jpeg";
  }

  // GIF87a / GIF89a
  if (
    head.byteLength >= 6 &&
    head[0] === 0x47 &&
    head[1] === 0x49 &&
    head[2] === 0x46 &&
    head[3] === 0x38 &&
    (head[4] === 0x37 || head[4] === 0x39) &&
    head[5] === 0x61
  ) {
    return "image/gif";
  }

  // WEBP: RIFF....WEBP
  if (
    head.byteLength >= 12 &&
    head[0] === 0x52 &&
    head[1] === 0x49 &&
    head[2] === 0x46 &&
    head[3] === 0x46 &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

function hasPdfMagicHeader(head: Uint8Array): boolean {
  // %PDF-
  return (
    head.byteLength >= 5 &&
    head[0] === 0x25 &&
    head[1] === 0x50 &&
    head[2] === 0x44 &&
    head[3] === 0x46 &&
    head[4] === 0x2d
  );
}

function validateUtf8TextSlices(slices: readonly Uint8Array[]): boolean {
  let total = 0;
  for (const slice of slices) {
    total += slice.byteLength;
    for (let i = 0; i < slice.byteLength; i++) {
      if (slice[i] === 0x00) {
        return false;
      }
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const slice of slices) {
    combined.set(slice, offset);
    offset += slice.byteLength;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(combined);
    return true;
  } catch {
    return false;
  }
}

/**
 * Classifies whether a decrypted file is safe for zero-disk in-RAM preview.
 * Always returns canonical MIME types derived from our strict allowlist and
 * magic-byte inspection rather than trusting sender-supplied MIME strings.
 */
export function classifyPreviewableFile(
  filename: string,
  mimeType: string,
  sizeBytes: number,
  slices?: readonly Uint8Array[],
): PreviewClassification {
  const lowerName = filename.trim().toLowerCase();
  const ext = getLowerExtension(filename);
  const normalizedMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";

  if (
    BLOCKED_ACTIVE_EXTENSIONS.has(ext) ||
    BLOCKED_ACTIVE_MIMES.has(normalizedMime)
  ) {
    return {
      kind: "unsupported",
      canonicalMimeType: "application/octet-stream",
      reason: "Active HTML, SVG, or executable content cannot be previewed.",
    };
  }

  const extImageMime = IMAGE_EXTENSIONS[ext];
  const declaredImageMime = CANONICAL_IMAGE_MIMES.has(
    normalizedMime as CanonicalImageMime,
  )
    ? (normalizedMime as CanonicalImageMime)
    : undefined;

  if (extImageMime || declaredImageMime) {
    if (sizeBytes > MAX_IMAGE_PREVIEW_BYTES) {
      return {
        kind: "unsupported",
        canonicalMimeType: "application/octet-stream",
        reason: "Image exceeds the 25 MiB in-RAM preview limit.",
      };
    }
    if (slices) {
      const detected = detectMagicImageMime(readLeadingBytes(slices, 16));
      if (!detected) {
        return {
          kind: "unsupported",
          canonicalMimeType: "application/octet-stream",
          reason: "Image file header failed magic-byte validation.",
        };
      }
      return {
        kind: "image",
        canonicalMimeType: detected,
        label: detected.replace("image/", "").toUpperCase(),
      };
    }
    return {
      kind: "image",
      canonicalMimeType: extImageMime ?? declaredImageMime!,
      label: "Image",
    };
  }

  if (ext === ".pdf" || normalizedMime === "application/pdf") {
    if (sizeBytes > MAX_PDF_PREVIEW_BYTES) {
      return {
        kind: "unsupported",
        canonicalMimeType: "application/octet-stream",
        reason: "PDF exceeds the 50 MiB in-RAM preview limit.",
      };
    }
    if (slices) {
      const hasPdf = hasPdfMagicHeader(readLeadingBytes(slices, 8));
      if (!hasPdf) {
        return {
          kind: "unsupported",
          canonicalMimeType: "application/octet-stream",
          reason: "PDF file failed %PDF- signature verification.",
        };
      }
    }
    return {
      kind: "pdf",
      canonicalMimeType: "application/pdf",
      label: "PDF",
    };
  }

  if (
    TEXT_EXTENSIONS.has(ext) ||
    TEXT_BASENAMES.has(lowerName) ||
    TEXT_MIMES.has(normalizedMime)
  ) {
    if (sizeBytes > MAX_TEXT_PREVIEW_BYTES) {
      return {
        kind: "unsupported",
        canonicalMimeType: "application/octet-stream",
        reason: "Text file exceeds the 2 MiB in-RAM preview limit.",
      };
    }
    if (slices && !validateUtf8TextSlices(slices)) {
      return {
        kind: "unsupported",
        canonicalMimeType: "application/octet-stream",
        reason: "File contains binary or invalid UTF-8 sequences.",
      };
    }
    return {
      kind: "text",
      canonicalMimeType: "text/plain;charset=utf-8",
      label: "Text",
    };
  }

  return {
    kind: "unsupported",
    canonicalMimeType: "application/octet-stream",
    reason: "Preview is not supported for this binary file type.",
  };
}
