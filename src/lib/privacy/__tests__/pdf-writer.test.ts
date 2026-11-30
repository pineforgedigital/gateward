import { describe, expect, it } from "vitest";
import {
  assembleImagesToPdf,
  computePdfPageDimensionsPt,
  MAX_PDF_ASSEMBLY_PAGES,
  sanitizeOutputPdfFilename,
  stripJpegMetadataMarkers,
} from "@/lib/privacy/pdf-writer";

function buildSyntheticJpeg(options?: {
  app1Text?: string;
  commentText?: string;
}): Uint8Array {
  const chunks: number[] = [];
  const pushBytes = (bytes: Uint8Array | number[]) => {
    for (const b of bytes) chunks.push(b);
  };

  // SOI
  pushBytes([0xff, 0xd8]);

  // APP0 JFIF
  pushBytes([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);

  if (options?.app1Text) {
    const payload = new TextEncoder().encode(options.app1Text);
    const segLen = payload.byteLength + 2;
    pushBytes([0xff, 0xe1, (segLen >> 8) & 0xff, segLen & 0xff]);
    pushBytes(payload);
  }

  if (options?.commentText) {
    const payload = new TextEncoder().encode(options.commentText);
    const segLen = payload.byteLength + 2;
    pushBytes([0xff, 0xfe, (segLen >> 8) & 0xff, segLen & 0xff]);
    pushBytes(payload);
  }

  // Minimal SOF0 frame
  pushBytes([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00]);

  // SOS + entropy bytes (including 0xFF 0x00 stuffed byte) + EOI
  pushBytes([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  pushBytes([0x12, 0x34, 0xff, 0x00, 0x56, 0x78]);
  pushBytes([0xff, 0xd9]);

  return new Uint8Array(chunks);
}

describe("Zero-dependency PDF writer & JPEG metadata stripper", () => {
  it("strips APP1 EXIF/GPS and COM comment segments while preserving scan data", () => {
    const dirty = buildSyntheticJpeg({
      app1Text: "Exif\0\0SECRET-GPS-LAT-37.7749-LON-122.4194",
      commentText: "iPhone-17-Camera-Serial-999",
    });

    const cleaned = stripJpegMetadataMarkers(dirty);
    const cleanedLatin1 = Buffer.from(cleaned).toString("latin1");

    expect(cleaned[0]).toBe(0xff);
    expect(cleaned[1]).toBe(0xd8);
    expect(cleaned[cleaned.byteLength - 2]).toBe(0xff);
    expect(cleaned[cleaned.byteLength - 1]).toBe(0xd9);
    expect(cleanedLatin1).not.toContain("SECRET-GPS");
    expect(cleanedLatin1).not.toContain("iPhone-17");
    expect(cleanedLatin1).toContain("JFIF");
    expect(cleaned.byteLength).toBeLessThan(dirty.byteLength);
  });

  it("assembles single and multi-page PDF-1.4 documents with exact xref offsets and zero /Info metadata", () => {
    const page1 = buildSyntheticJpeg({ app1Text: "Exif\0\0SECRET-EXIF-1" });
    const page2 = buildSyntheticJpeg({ commentText: "SECRET-COM-2" });

    const pdfBytes = assembleImagesToPdf([
      { jpegBytes: page1, widthPx: 1200, heightPx: 1600 },
      { jpegBytes: page2, widthPx: 1600, heightPx: 900 },
    ]);

    const pdfText = Buffer.from(pdfBytes).toString("latin1");
    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText.endsWith("%%EOF\n")).toBe(true);
    expect(pdfText).toContain("/Count 2");
    expect(pdfText).toContain("/DCTDecode");
    expect(pdfText).toContain("/Im0 Do");
    expect(pdfText).toContain("/Im1 Do");

    // Zero EXIF/COM or PDF /Info metadata leakage
    expect(pdfText).not.toContain("SECRET-EXIF-1");
    expect(pdfText).not.toContain("SECRET-COM-2");
    expect(pdfText).not.toContain("/Info");
    expect(pdfText).not.toContain("/Producer");
    expect(pdfText).not.toContain("/Creator");
    expect(pdfText).not.toContain("/Author");

    // Verify startxref & every xref object offset points to exact `N 0 obj`
    const startXrefMatch = /startxref\n(\d+)\n%%EOF/.exec(pdfText);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch![1]);
    expect(pdfText.slice(xrefOffset, xrefOffset + 5)).toBe("xref\n");

    const xrefSection = pdfText.slice(xrefOffset, startXrefMatch!.index);
    const entryMatches = [...xrefSection.matchAll(/^(\d{10}) 00000 n $/gm)];
    // 2 root objects + 2 * 3 page objects = 8 in-use objects
    expect(entryMatches.length).toBe(8);
    entryMatches.forEach((m, idx) => {
      const objOffset = Number(m[1]);
      const objId = idx + 1;
      expect(pdfText.slice(objOffset, objOffset + `${objId} 0 obj`.length)).toBe(
        `${objId} 0 obj`,
      );
    });
  });

  it("validates page bounds and preserves aspect ratio in US Letter bounds", () => {
    expect(() => assembleImagesToPdf([])).toThrow();
    const tiny = buildSyntheticJpeg();
    const tooMany = Array.from({ length: MAX_PDF_ASSEMBLY_PAGES + 1 }, () => ({
      jpegBytes: tiny,
      widthPx: 100,
      heightPx: 100,
    }));
    expect(() => assembleImagesToPdf(tooMany)).toThrow();

    const portrait = computePdfPageDimensionsPt(1000, 2000);
    expect(portrait.heightPt).toBe(792);
    expect(portrait.widthPt).toBe(396);

    const landscape = computePdfPageDimensionsPt(2000, 1000);
    expect(landscape.widthPt).toBe(612);
    expect(landscape.heightPt).toBe(306);

    expect(sanitizeOutputPdfFilename("  ../tax/return 2026  ")).toBe(
      "tax-return 2026.pdf",
    );
    expect(sanitizeOutputPdfFilename("scan.PDF")).toBe("scan.PDF");
    expect(sanitizeOutputPdfFilename("...")).toBe("redacted-document.pdf");
  });
});
