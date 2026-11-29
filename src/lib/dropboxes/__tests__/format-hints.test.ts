import { describe, expect, it } from "vitest";
import {
  checkFilesAgainstSlotExtensions,
  extractFileExtension,
  formatAcceptAttribute,
  MAX_ACCEPTED_EXTENSIONS,
  normalizeAcceptedExtensions,
  normalizeExtensionToken,
  parseExtensionInputCsv,
} from "@/lib/dropboxes/format-hints";

describe("Dropbox per-slot format hints", () => {
  it("normalizes extension tokens and enforces length/character bounds", () => {
    expect(normalizeExtensionToken(" .PDF ")).toBe("pdf");
    expect(normalizeExtensionToken("..tar")).toBe("tar");
    expect(normalizeExtensionToken("docx")).toBe("docx");
    expect(normalizeExtensionToken("")).toBeNull();
    expect(normalizeExtensionToken("p df")).toBeNull();
    expect(normalizeExtensionToken("bad/ext")).toBeNull();
    expect(normalizeExtensionToken("toolongext11")).toBeNull();
  });

  it("normalizes, deduplicates, and caps accepted extension lists", () => {
    expect(
      normalizeAcceptedExtensions([".PDF", "jpg", "pdf", "bad!", "PNG"]),
    ).toEqual(["pdf", "jpg", "png"]);

    const fifteen = Array.from({ length: 15 }, (_, i) => `ext${i}`);
    expect(normalizeAcceptedExtensions(fifteen)).toHaveLength(
      MAX_ACCEPTED_EXTENSIONS,
    );
    expect(normalizeAcceptedExtensions(null)).toEqual([]);
  });

  it("parses comma, space, and semicolon delimited inputs", () => {
    expect(parseExtensionInputCsv(" .pdf, jpg; png  webp ")).toEqual([
      "pdf",
      "jpg",
      "png",
      "webp",
    ]);
    expect(parseExtensionInputCsv("   ")).toEqual([]);
  });

  it("extracts lowercase extensions safely from filenames and paths", () => {
    expect(extractFileExtension("W2-2026.PDF")).toBe("pdf");
    expect(extractFileExtension("archive.tar.gz")).toBe("gz");
    expect(extractFileExtension("C:\\fakepath\\scan.jpeg")).toBe("jpeg");
    expect(extractFileExtension("README")).toBe("");
    expect(extractFileExtension(".gitignore")).toBe("");
    expect(extractFileExtension("trailing.")).toBe("");
  });

  it("checks files against accepted extensions and formats input accept attribute", () => {
    const files = [
      { name: "tax-return.PDF" },
      { name: "IMG_4417.jpg" },
      { name: "notes.txt" },
      { name: "noext" },
    ];

    const pdfOnly = checkFilesAgainstSlotExtensions(files, ["pdf"]);
    expect(pdfOnly.allMatch).toBe(false);
    expect(pdfOnly.matching.map((f) => f.name)).toEqual(["tax-return.PDF"]);
    expect(pdfOnly.mismatched.map((f) => f.name)).toEqual([
      "IMG_4417.jpg",
      "notes.txt",
      "noext",
    ]);

    const pdfOrJpg = checkFilesAgainstSlotExtensions(files.slice(0, 2), [
      "pdf",
      "jpg",
    ]);
    expect(pdfOrJpg.allMatch).toBe(true);
    expect(pdfOrJpg.mismatched).toEqual([]);

    // Empty accepted list accepts all files
    const acceptAll = checkFilesAgainstSlotExtensions(files, []);
    expect(acceptAll.allMatch).toBe(true);
    expect(acceptAll.matching).toHaveLength(4);

    expect(formatAcceptAttribute(["pdf", "jpg"])).toBe(".pdf,.jpg");
    expect(formatAcceptAttribute([])).toBeUndefined();
  });
});
