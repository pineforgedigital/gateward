import { describe, expect, it } from "vitest";
import {
  computeSignatureStampSha256Hex,
  hasDrawnSignatureContent,
  MAX_TYPED_INITIALS_CHARS,
  sanitizeTypedSignatureText,
} from "@/lib/privacy/signature-stamp";

describe("Attestation signature stamp helpers", () => {
  it("sanitizes typed initials and enforces max character cap", () => {
    expect(sanitizeTypedSignatureText("  Jane\t\n  Doe  \u0007")).toBe(
      "Jane Doe",
    );
    const long = "A".repeat(MAX_TYPED_INITIALS_CHARS + 15);
    expect(sanitizeTypedSignatureText(long).length).toBe(
      MAX_TYPED_INITIALS_CHARS,
    );
  });

  it("detects non-empty drawn strokes", () => {
    expect(hasDrawnSignatureContent([])).toBe(false);
    expect(hasDrawnSignatureContent([[]])).toBe(false);
    expect(hasDrawnSignatureContent([[{ x: 10, y: 20 }]])).toBe(true);
  });

  it("computes deterministic SHA-256 hex digests for PNG signature stamps", async () => {
    const pngSample = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const digestA = await computeSignatureStampSha256Hex(pngSample);
    const digestB = await computeSignatureStampSha256Hex(pngSample);
    expect(digestA).toMatch(/^[0-9a-f]{64}$/);
    expect(digestA).toBe(digestB);

    const altered = new Uint8Array(pngSample);
    altered[altered.length - 1] = 99;
    expect(await computeSignatureStampSha256Hex(altered)).not.toBe(digestA);
  });
});
