import {
  clampBox,
  loadOrientedImageSource,
  type NormalizedRedactionBox,
} from "@/lib/privacy/redact-image";

export const MAX_PDF_ASSEMBLY_PAGES = 20;
export const MAX_PDF_PAGE_EDGE_PX = 2400;

const LETTER_WIDTH_PT = 612;
const LETTER_HEIGHT_PT = 792;

export interface PdfImagePageInput {
  readonly jpegBytes: Uint8Array;
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface RedactablePdfPageSpec {
  readonly file: File;
  readonly boxes: readonly NormalizedRedactionBox[];
  readonly rotationDeg?: 0 | 90 | 180 | 270;
}

const asciiEncoder = new TextEncoder();

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.byteLength;
  }
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/**
 * Strips JPEG metadata segments (APP1..APP15 including EXIF/GPS/XMP/IPTC/ICC,
 * and COM comment markers) while preserving SOI, APP0, quantization/Huffman tables,
 * SOF frames, and the entropy-coded SOS scan stream through EOI.
 */
export function stripJpegMetadataMarkers(
  jpegBytes: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (
    jpegBytes.byteLength < 4 ||
    jpegBytes[0] !== 0xff ||
    jpegBytes[1] !== 0xd8
  ) {
    throw new Error("Invalid JPEG byte stream (missing SOI header).");
  }

  const out: Uint8Array[] = [jpegBytes.slice(0, 2)];
  let pos = 2;

  while (pos < jpegBytes.byteLength) {
    // Advance to the next 0xFF marker prefix; skip fill bytes
    if (jpegBytes[pos] !== 0xff) {
      throw new Error("Malformed JPEG segment alignment.");
    }
    while (pos < jpegBytes.byteLength && jpegBytes[pos] === 0xff) {
      pos++;
    }
    if (pos >= jpegBytes.byteLength) {
      break;
    }

    const marker = jpegBytes[pos]!;
    pos++;

    // EOI (0xD9)
    if (marker === 0xd9) {
      out.push(new Uint8Array([0xff, 0xd9]));
      break;
    }

    // Standalone markers with no length field: TEM (0x01) and RST0..RST7 (0xD0..0xD7)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(new Uint8Array([0xff, marker]));
      continue;
    }

    // Start of Scan (0xDA): has header length followed by entropy-coded data until next non-RST marker
    if (marker === 0xda) {
      if (pos + 2 > jpegBytes.byteLength) {
        throw new Error("Truncated JPEG SOS header.");
      }
      const segLen = (jpegBytes[pos]! << 8) | jpegBytes[pos + 1]!;
      if (segLen < 2 || pos + segLen > jpegBytes.byteLength) {
        throw new Error("Invalid JPEG SOS length.");
      }
      const sosStart = pos - 2;
      pos += segLen;

      // Scan entropy-coded bytes until a real marker (0xFF followed by != 0x00 and not RST0..RST7)
      while (pos < jpegBytes.byteLength) {
        if (jpegBytes[pos] !== 0xff) {
          pos++;
          continue;
        }
        let nextPos = pos + 1;
        while (nextPos < jpegBytes.byteLength && jpegBytes[nextPos] === 0xff) {
          nextPos++;
        }
        if (nextPos >= jpegBytes.byteLength) {
          pos = jpegBytes.byteLength;
          break;
        }
        const nextMarker = jpegBytes[nextPos]!;
        if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
          pos = nextPos + 1;
          continue;
        }
        // Reached next marker (typically EOI 0xD9 or another scan)
        break;
      }

      out.push(jpegBytes.slice(sosStart, pos));
      continue;
    }

    if (pos + 2 > jpegBytes.byteLength) {
      throw new Error("Truncated JPEG marker length.");
    }
    const segLen = (jpegBytes[pos]! << 8) | jpegBytes[pos + 1]!;
    if (segLen < 2 || pos + segLen > jpegBytes.byteLength) {
      throw new Error("Invalid JPEG marker segment length.");
    }

    const segStart = pos - 2;
    const segEnd = pos + segLen;
    if (marker === 0xe0) {
      // Keep only a thumbnail-free JFIF APP0 header; drop JFXX and any embedded thumbnails.
      const isJfif =
        segLen >= 16 &&
        jpegBytes[pos + 2] === 0x4a && // 'J'
        jpegBytes[pos + 3] === 0x46 && // 'F'
        jpegBytes[pos + 4] === 0x49 && // 'I'
        jpegBytes[pos + 5] === 0x46 && // 'F'
        jpegBytes[pos + 6] === 0x00;
      if (isJfif) {
        const cleanJfif = new Uint8Array(18);
        cleanJfif[0] = 0xff;
        cleanJfif[1] = 0xe0;
        cleanJfif[2] = 0x00;
        cleanJfif[3] = 0x10;
        cleanJfif.set(jpegBytes.subarray(pos + 2, pos + 14), 4);
        cleanJfif[16] = 0x00; // Xthumbnail
        cleanJfif[17] = 0x00; // Ythumbnail
        out.push(cleanJfif);
      }
      pos = segEnd;
      continue;
    }

    // Strip APP1..APP15 (0xE1..0xEF) and COM (0xFE)
    const shouldStrip =
      (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;

    if (!shouldStrip) {
      out.push(jpegBytes.slice(segStart, segEnd));
    }
    pos = segEnd;
  }

  return concatChunks(out);
}

/**
 * Scales pixel dimensions proportionally to fit inside a US Letter bounding box
 * (612 x 792 pt) while preserving exact aspect ratio.
 */
export function computePdfPageDimensionsPt(
  widthPx: number,
  heightPx: number,
): { widthPt: number; heightPt: number } {
  if (!Number.isFinite(widthPx) || !Number.isFinite(heightPx) || widthPx <= 0 || heightPx <= 0) {
    throw new Error("PDF page dimensions must be positive finite numbers.");
  }

  const scale = Math.min(
    LETTER_WIDTH_PT / widthPx,
    LETTER_HEIGHT_PT / heightPx,
  );
  return {
    widthPt: Math.max(1, Math.round(widthPx * scale * 100) / 100),
    heightPt: Math.max(1, Math.round(heightPx * scale * 100) / 100),
  };
}

/**
 * Pure TypeScript zero-dependency PDF-1.4 writer embedding stripped JPEG XObjects.
 * Emits zero `/Info` metadata (no Producer, Creator, Author, or timestamps) and
 * constructs an exact byte-offset cross-reference table.
 */
export function assembleImagesToPdf(
  pages: readonly PdfImagePageInput[],
): Uint8Array<ArrayBuffer> {
  if (pages.length === 0) {
    throw new Error("At least one page is required to build a PDF.");
  }
  if (pages.length > MAX_PDF_ASSEMBLY_PAGES) {
    throw new Error(
      `At most ${MAX_PDF_ASSEMBLY_PAGES} pages can be combined into one PDF.`,
    );
  }

  const cleanedJpegs: Uint8Array<ArrayBuffer>[] = [];
  try {
    for (const page of pages) {
      if (
        !Number.isFinite(page.widthPx) ||
        !Number.isFinite(page.heightPx) ||
        page.widthPx <= 0 ||
        page.heightPx <= 0
      ) {
        throw new Error("Invalid page image dimensions for PDF assembly.");
      }
      cleanedJpegs.push(stripJpegMetadataMarkers(page.jpegBytes));
    }

    const chunks: Uint8Array[] = [];
    let currentOffset = 0;
    const pushBytes = (bytes: Uint8Array) => {
      chunks.push(bytes);
      currentOffset += bytes.byteLength;
    };
    const pushAscii = (text: string) => {
      pushBytes(asciiEncoder.encode(text));
    };

    // %PDF-1.4 header + 4-byte binary marker comment
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const objectOffsets: number[] = [0]; // index 0 is free object 0
    const pageCount = pages.length;
    // Object numbering:
    // 1 = Catalog, 2 = Pages
    // Per page i (0..pageCount-1):
    //   imageObjId   = 3 + i * 3
    //   contentObjId = 4 + i * 3
    //   pageObjId    = 5 + i * 3
    const pageObjIds: number[] = [];
    for (let i = 0; i < pageCount; i++) {
      pageObjIds.push(5 + i * 3);
    }

    // 1 0 obj: Catalog
    objectOffsets[1] = currentOffset;
    pushAscii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // 2 0 obj: Pages
    objectOffsets[2] = currentOffset;
    const kidsRefs = pageObjIds.map((id) => `${id} 0 R`).join(" ");
    pushAscii(`2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [ ${kidsRefs} ] >>\nendobj\n`);

    for (let i = 0; i < pageCount; i++) {
      const page = pages[i]!;
      const jpeg = cleanedJpegs[i]!;
      const widthPx = Math.round(page.widthPx);
      const heightPx = Math.round(page.heightPx);
      const { widthPt, heightPt } = computePdfPageDimensionsPt(widthPx, heightPx);

      const imageObjId = 3 + i * 3;
      const contentObjId = 4 + i * 3;
      const pageObjId = 5 + i * 3;
      const imageName = `Im${i}`;

      // Image XObject
      objectOffsets[imageObjId] = currentOffset;
      pushAscii(
        `${imageObjId} 0 obj\n` +
          `<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\n` +
          `stream\n`,
      );
      pushBytes(jpeg);
      pushAscii("\nendstream\nendobj\n");

      // Content stream
      const contentStream = `q\n${widthPt} 0 0 ${heightPt} 0 0 cm\n/${imageName} Do\nQ\n`;
      const contentBytes = asciiEncoder.encode(contentStream);
      objectOffsets[contentObjId] = currentOffset;
      pushAscii(
        `${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`,
      );
      pushBytes(contentBytes);
      pushAscii("endstream\nendobj\n");

      // Page object
      objectOffsets[pageObjId] = currentOffset;
      pushAscii(
        `${pageObjId} 0 obj\n` +
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] ` +
          `/Resources << /XObject << /${imageName} ${imageObjId} 0 R >> >> ` +
          `/Contents ${contentObjId} 0 R >>\nendobj\n`,
      );
    }

    const totalObjects = 2 + pageCount * 3 + 1;
    const xrefOffset = currentOffset;
    pushAscii(`xref\n0 ${totalObjects}\n`);
    pushAscii("0000000000 65535 f \n");
    for (let objId = 1; objId < totalObjects; objId++) {
      const offsetStr = String(objectOffsets[objId] ?? 0).padStart(10, "0");
      pushAscii(`${offsetStr} 00000 n \n`);
    }

    pushAscii(
      `trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
    );

    return concatChunks(chunks);
  } finally {
    for (const buf of cleanedJpegs) {
      buf.fill(0);
    }
  }
}

export function sanitizeOutputPdfFilename(raw: string): string {
  const base = raw
    .trim()
    .replace(/[\\/]+/g, "-")
    .replace(/[\u0000-\u001F\u007F]/g, "");
  const withoutDots = base.replace(/^[.-]+/, "").trim();
  const safeBase = withoutDots.length > 0 ? withoutDots : "redacted-document";
  const withExt = safeBase.toLowerCase().endsWith(".pdf")
    ? safeBase
    : `${safeBase}.pdf`;
  return withExt.slice(0, 120);
}

/**
 * Flattens one or more image pages (with optional 90-degree rotations and opaque
 * `#0A2540` Canvas 2D redaction boxes) into metadata-stripped JPEGs and assembles
 * them client-side into a single clean `%PDF-1.4` File before encryption.
 */
export async function flattenPagesToRedactedPdf(
  pages: readonly RedactablePdfPageSpec[],
  outputFilename = "redacted-document.pdf",
): Promise<File> {
  if (pages.length === 0) {
    throw new Error("Select at least one image page to package as PDF.");
  }
  if (pages.length > MAX_PDF_ASSEMBLY_PAGES) {
    throw new Error(
      `At most ${MAX_PDF_ASSEMBLY_PAGES} pages can be combined into one PDF.`,
    );
  }

  const encodedPages: PdfImagePageInput[] = [];
  const tempJpegBuffers: Uint8Array<ArrayBuffer>[] = [];

  try {
    for (const spec of pages) {
      const source = await loadOrientedImageSource(spec.file);
      const canvas = document.createElement("canvas");
      try {
        const rotation = spec.rotationDeg ?? 0;
        const swapAxes = rotation === 90 || rotation === 270;
        const naturalW = Math.max(1, source.width);
        const naturalH = Math.max(1, source.height);
        const rotatedW = swapAxes ? naturalH : naturalW;
        const rotatedH = swapAxes ? naturalW : naturalH;

        const longest = Math.max(rotatedW, rotatedH);
        const scale =
          longest > MAX_PDF_PAGE_EDGE_PX ? MAX_PDF_PAGE_EDGE_PX / longest : 1;
        const outW = Math.max(1, Math.round(rotatedW * scale));
        const outH = Math.max(1, Math.round(rotatedH * scale));
        const drawW = Math.max(1, Math.round(naturalW * scale));
        const drawH = Math.max(1, Math.round(naturalH * scale));

        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error("Canvas 2D context is unavailable in this browser.");
        }

        // Fill white background so transparent PNGs flatten cleanly into JPEG
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, outW, outH);
        ctx.save();
        ctx.translate(outW / 2, outH / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.translate(-drawW / 2, -drawH / 2);
        source.drawToCanvas(ctx, drawW, drawH);
        ctx.restore();

        // Bake opaque redaction boxes in rotated page coordinates
        ctx.fillStyle = "#0A2540";
        for (const rawBox of spec.boxes) {
          const box = clampBox(rawBox);
          if (box.width <= 0 || box.height <= 0) continue;
          const x0 = Math.floor(box.x * outW);
          const y0 = Math.floor(box.y * outH);
          const x1 = Math.ceil((box.x + box.width) * outW);
          const y1 = Math.ceil((box.y + box.height) * outH);
          ctx.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        }

        const jpegBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (res) => {
              if (res) resolve(res);
              else reject(new Error("Failed to encode page into JPEG."));
            },
            "image/jpeg",
            0.9,
          );
        });
        const rawBuf = new Uint8Array(await jpegBlob.arrayBuffer());
        tempJpegBuffers.push(rawBuf);
        encodedPages.push({
          jpegBytes: rawBuf,
          widthPx: outW,
          heightPx: outH,
        });
      } finally {
        source.dispose();
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    const pdfBytes = assembleImagesToPdf(encodedPages);
    const safeFilename = sanitizeOutputPdfFilename(outputFilename);
    return new File([pdfBytes], safeFilename, {
      type: "application/pdf",
      lastModified: Date.now(),
    });
  } finally {
    for (const buf of tempJpegBuffers) {
      buf.fill(0);
    }
  }
}
