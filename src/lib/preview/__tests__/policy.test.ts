import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy } from "../../security/csp";
import { classifyPreviewableFile } from "../policy";

const PNG_MAGIC = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP_MAGIC = new TextEncoder().encode("RIFF\x24\x00\x00\x00WEBPVP8 ");
const GIF_MAGIC = new TextEncoder().encode("GIF89a\x01\x00\x01\x00");
const PDF_MAGIC = new TextEncoder().encode("%PDF-1.7\n%");

describe("Zero-Disk Preview Security Policy & Strict CSP", () => {
  it("verifies raster image magic bytes and overrides spoofed sender MIME types", () => {
    const png = classifyPreviewableFile("photo.png", "image/jpeg", PNG_MAGIC.byteLength, [PNG_MAGIC]);
    expect(png.kind).toBe("image");
    expect(png.canonicalMimeType).toBe("image/png");

    const jpg = classifyPreviewableFile("photo.jpg", "application/octet-stream", JPEG_MAGIC.byteLength, [JPEG_MAGIC]);
    expect(jpg.kind).toBe("image");
    expect(jpg.canonicalMimeType).toBe("image/jpeg");

    const webp = classifyPreviewableFile("pic.webp", "image/webp", WEBP_MAGIC.byteLength, [WEBP_MAGIC]);
    expect(webp.kind).toBe("image");
    expect(webp.canonicalMimeType).toBe("image/webp");

    const gif = classifyPreviewableFile("anim.gif", "image/gif", GIF_MAGIC.byteLength, [GIF_MAGIC]);
    expect(gif.kind).toBe("image");
    expect(gif.canonicalMimeType).toBe("image/gif");
  });

  it("verifies %PDF- header for PDF previews and rejects spoofed PDF/image bytes", () => {
    const validPdf = classifyPreviewableFile("contract.pdf", "application/pdf", PDF_MAGIC.byteLength, [PDF_MAGIC]);
    expect(validPdf.kind).toBe("pdf");
    expect(validPdf.canonicalMimeType).toBe("application/pdf");

    const fakePdfBytes = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const spoofedPdf = classifyPreviewableFile("evil.pdf", "application/pdf", fakePdfBytes.byteLength, [fakePdfBytes]);
    expect(spoofedPdf.kind).toBe("unsupported");

    const spoofedPng = classifyPreviewableFile("evil.png", "image/png", fakePdfBytes.byteLength, [fakePdfBytes]);
    expect(spoofedPng.kind).toBe("unsupported");
  });

  it("explicitly blocks SVG and HTML from active rendering", () => {
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    const svg = classifyPreviewableFile("logo.svg", "image/svg+xml", svgBytes.byteLength, [svgBytes]);
    expect(svg.kind).toBe("unsupported");

    const html = classifyPreviewableFile("page.html", "text/html", 128);
    expect(html.kind).toBe("unsupported");

    const disguisedSvg = classifyPreviewableFile("vector.svg", "image/png", PNG_MAGIC.byteLength, [PNG_MAGIC]);
    expect(disguisedSvg.kind).toBe("unsupported");
  });

  it("allows UTF-8 text/code files and rejects NUL binary payloads", () => {
    const envBytes = new TextEncoder().encode("DATABASE_URL=postgres://localhost/test\n");
    const env = classifyPreviewableFile(".env.production", "application/octet-stream", envBytes.byteLength, [envBytes]);
    expect(env.kind).toBe("text");
    expect(env.canonicalMimeType).toBe("text/plain;charset=utf-8");

    const nulBytes = new Uint8Array([0x61, 0x62, 0x00, 0x63]);
    const binaryDisguisedAsTxt = classifyPreviewableFile("notes.txt", "text/plain", nulBytes.byteLength, [nulBytes]);
    expect(binaryDisguisedAsTxt.kind).toBe("unsupported");
  });

  it("keeps strict default-src 'none' and nonce script-src while adding frame-src blob: and object-src 'none'", () => {
    const csp = buildContentSecurityPolicy({
      nonce: "test-nonce-123",
      isDev: false,
      storageOrigin: "https://r2.example.com",
    });

    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'nonce-test-nonce-123' 'strict-dynamic'");
    expect(csp).toContain("frame-src blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
