import { describe, expect, it } from "vitest";
import { buildStoreZip, computeCrc32 } from "../zip";

interface ParsedZipEntry {
  name: string;
  data: Uint8Array;
  crc32: number;
  method: number;
  gpbf: number;
}

function parseStoreZip(zipBytes: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(
    zipBytes.buffer,
    zipBytes.byteOffset,
    zipBytes.byteLength,
  );
  const decoder = new TextDecoder();

  // Locate End of Central Directory record at the end
  const eocdOffset = zipBytes.length - 22;
  expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  expect(cdOffset + cdSize).toBe(eocdOffset);

  const entries: ParsedZipEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const gpbf = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc32 = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const localOffset = view.getUint32(cursor + 42, true);

    expect(compressedSize).toBe(uncompressedSize);
    const name = decoder.decode(
      zipBytes.subarray(cursor + 46, cursor + 46 + nameLen),
    );
    cursor += 46 + nameLen;

    // Cross-check Local File Header
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = zipBytes.subarray(dataStart, dataStart + uncompressedSize);

    entries.push({ name, data, crc32, method, gpbf });
  }

  return entries;
}

describe("buildStoreZip", () => {
  it("packages single and multiple files with valid STORE headers and CRC-32 checksums", () => {
    const encoder = new TextEncoder();
    const alpha = encoder.encode("Hello encrypted world");
    const beta = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);

    const zip = buildStoreZip([
      {
        name: "welcome.txt",
        data: alpha,
        modifiedAt: new Date("2026-12-13T15:30:00Z"),
      },
      {
        name: "binary.bin",
        data: beta,
        modifiedAt: new Date("2026-12-13T15:31:00Z"),
      },
    ]);

    expect(zip.buffer).toBeInstanceOf(ArrayBuffer);
    const parsed = parseStoreZip(zip);
    expect(parsed).toHaveLength(2);

    expect(parsed[0]!.name).toBe("welcome.txt");
    expect(parsed[0]!.method).toBe(0);
    expect(parsed[0]!.gpbf & 0x0800).toBe(0x0800);
    expect(parsed[0]!.crc32).toBe(computeCrc32(alpha));
    expect(Array.from(parsed[0]!.data)).toEqual(Array.from(alpha));

    expect(parsed[1]!.name).toBe("binary.bin");
    expect(parsed[1]!.crc32).toBe(computeCrc32(beta));
    expect(Array.from(parsed[1]!.data)).toEqual(Array.from(beta));
  });

  it("deduplicates repeated filenames cleanly before extensions", () => {
    const encoder = new TextEncoder();
    const zip = buildStoreZip([
      { name: "report.pdf", data: encoder.encode("first") },
      { name: "report.pdf", data: encoder.encode("second") },
      { name: "REPORT.pdf", data: encoder.encode("third") },
      { name: "notes", data: encoder.encode("a") },
      { name: "notes", data: encoder.encode("b") },
    ]);

    const parsed = parseStoreZip(zip);
    expect(parsed.map((e) => e.name)).toEqual([
      "report.pdf",
      "report (2).pdf",
      "REPORT (3).pdf",
      "notes",
      "notes (2)",
    ]);
  });

  it("strips path traversal segments and preserves UTF-8 filenames", () => {
    const encoder = new TextEncoder();
    const payload = encoder.encode("secret body");
    const zip = buildStoreZip([
      { name: "C:\\Users\\Alice\\..\\..\\secret.txt", data: payload },
      { name: "../../résumé-2026.pdf", data: payload },
    ]);

    const parsed = parseStoreZip(zip);
    expect(parsed.map((e) => e.name)).toEqual([
      "Users/Alice/secret.txt",
      "résumé-2026.pdf",
    ]);
  });
});
