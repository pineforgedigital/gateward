import { describe, expect, it } from "vitest";
import {
  MAX_RENAME_PATTERN_CHARS,
  resolveBundleDownloadFilenames,
  resolveDownloadFilename,
  sanitizeFilenameSegment,
  validateRenamePattern,
} from "@/lib/dropboxes/rename-pattern";

describe("Zero-knowledge client-side rename patterns", () => {
  it("validates structural token patterns and rejects unsafe characters", () => {
    expect(validateRenamePattern(null)).toEqual({ ok: true, pattern: null });
    expect(validateRenamePattern("   ")).toEqual({ ok: true, pattern: null });
    expect(validateRenamePattern("{matter}_{slot}_{date}_{index}")).toEqual({
      ok: true,
      pattern: "{matter}_{slot}_{date}_{index}",
    });

    // Rejects unknown tokens, spaces, traversal, braces, and overlong strings
    expect(validateRenamePattern("{secret}_{slot}").ok).toBe(false);
    expect(validateRenamePattern("{slot} {date}").ok).toBe(false);
    expect(validateRenamePattern("../{slot}").ok).toBe(false);
    expect(validateRenamePattern("prefix/{slot}").ok).toBe(false);
    expect(validateRenamePattern("{slot").ok).toBe(false);
    expect(validateRenamePattern("slot}").ok).toBe(false);
    expect(validateRenamePattern("___").ok).toBe(false);
    expect(
      validateRenamePattern("a".repeat(MAX_RENAME_PATTERN_CHARS + 1)).ok,
    ).toBe(false);
  });

  it("sanitizes arbitrary segments safely", () => {
    expect(sanitizeFilenameSegment("Acme Corp / Q4 Tax (2026)!")).toBe(
      "Acme_Corp_Q4_Tax_2026",
    );
    expect(sanitizeFilenameSegment("Café & Résumé")).toBe("Cafe_Resume");
    expect(sanitizeFilenameSegment("..///..")).toBe("");
  });

  it("expands tokens in browser RAM, omits locked {matter}, and preserves extensions", () => {
    expect(
      resolveDownloadFilename({
        pattern: "{matter}_{slot}_{date}_{index}",
        originalName: "IMG_4417.JPG",
        matterLabel: "Miller Divorce 2026",
        slotKey: "signed_w2",
        dropboxTitle: "Tax Intake",
        submittedAtIso: "2026-11-29T18:30:00.000Z",
        index: 0,
        totalFiles: 3,
      }),
    ).toBe("Miller_Divorce_2026_signed_w2_2026-11-29_01.jpg");

    // When {matter} is unavailable (null/locked), collapses separators cleanly
    expect(
      resolveDownloadFilename({
        pattern: "{matter}_{slot}_{date}_{index}",
        originalName: "IMG_4417.pdf",
        matterLabel: null,
        slotKey: "signed_w2",
        submittedAtIso: "2026-11-29T18:30:00.000Z",
        index: 1,
        totalFiles: 12,
      }),
    ).toBe("signed_w2_2026-11-29_02.pdf");

    // {dropbox} and {orig} expansion
    expect(
      resolveDownloadFilename({
        pattern: "{dropbox}_{orig}",
        originalName: "Passport Scan.png",
        dropboxTitle: "Client Onboarding",
        index: 0,
        totalFiles: 1,
      }),
    ).toBe("Client_Onboarding_Passport_Scan.png");

    // Falls back cleanly when pattern is null/empty
    expect(
      resolveDownloadFilename({
        pattern: null,
        originalName: "../../evil name.txt",
        index: 0,
        totalFiles: 1,
      }),
    ).toBe("evil_name.txt");
  });

  it("guards against Windows reserved basenames", () => {
    expect(
      resolveDownloadFilename({
        pattern: "{orig}",
        originalName: "CON.txt",
        index: 0,
        totalFiles: 1,
      }),
    ).toBe("file_CON.txt");

    expect(
      resolveDownloadFilename({
        pattern: "{slot}",
        originalName: "scan.pdf",
        slotKey: "NUL",
        index: 0,
        totalFiles: 1,
      }),
    ).toBe("file_NUL.pdf");
  });

  it("deduplicates colliding bundle filenames before the extension", () => {
    const resolved = resolveBundleDownloadFilenames(
      [
        { name: "page1.pdf" },
        { name: "page2.pdf" },
        { name: "page3.pdf" },
        { name: "photo.jpg" },
      ],
      {
        pattern: "{slot}_{date}",
        slotKey: "signed_w2",
        submittedAtIso: "2026-11-29T12:00:00.000Z",
      },
    );

    expect(resolved).toEqual([
      "signed_w2_2026-11-29.pdf",
      "signed_w2_2026-11-29_2.pdf",
      "signed_w2_2026-11-29_3.pdf",
      "signed_w2_2026-11-29.jpg",
    ]);
  });
});
