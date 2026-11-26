import { describe, expect, it } from "vitest";
import { encodeQrMatrix, qrMatrixToSvgPath } from "../encoder";

function getMod(modules: Uint8Array, size: number, r: number, c: number): number {
  return modules[r * size + c]!;
}

function assertFinderPattern(
  modules: Uint8Array,
  size: number,
  top: number,
  left: number,
) {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const onOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const expected = onOuter || inCore ? 1 : 0;
      expect(getMod(modules, size, top + dr, left + dc)).toBe(expected);
    }
  }
}

function assertStructuralInvariants(value: string) {
  const matrix = encodeQrMatrix(value);
  const { size, version, modules, quietZone } = matrix;
  expect(size).toBe(17 + 4 * version);
  expect(quietZone).toBe(4);
  expect(modules.length).toBe(size * size);

  // Three 7x7 finder patterns
  assertFinderPattern(modules, size, 0, 0);
  assertFinderPattern(modules, size, 0, size - 7);
  assertFinderPattern(modules, size, size - 7, 0);

  // 1-module white separators around each finder
  for (let i = 0; i < 8; i++) {
    expect(getMod(modules, size, 7, i)).toBe(0);
    expect(getMod(modules, size, i, 7)).toBe(0);

    expect(getMod(modules, size, 7, size - 8 + i)).toBe(0);
    expect(getMod(modules, size, i, size - 8)).toBe(0);

    expect(getMod(modules, size, size - 8, i)).toBe(0);
    expect(getMod(modules, size, size - 8 + i, 7)).toBe(0);
  }

  // Alternating timing patterns along row 6 and col 6
  for (let i = 8; i <= size - 9; i++) {
    const expected = i % 2 === 0 ? 1 : 0;
    expect(getMod(modules, size, 6, i)).toBe(expected);
    expect(getMod(modules, size, i, 6)).toBe(expected);
  }

  // Mandatory ISO dark module at (4 * version + 9, 8)
  expect(getMod(modules, size, 4 * version + 9, 8)).toBe(1);

  return matrix;
}

describe("Pure TypeScript QR Encoder (ISO/IEC 18004 ECC Level M)", () => {
  it("is deterministic and emits valid SVG path framing for short inputs", () => {
    const m1 = assertStructuralInvariants("https://gateward.dev/u/abc");
    const m2 = encodeQrMatrix("https://gateward.dev/u/abc");
    expect(Array.from(m1.modules)).toEqual(Array.from(m2.modules));

    const svg1 = qrMatrixToSvgPath(m1);
    const svg2 = qrMatrixToSvgPath(m2);
    expect(svg1.viewBoxSize).toBe(m1.size + 8);
    expect(svg1.pathData).toBe(svg2.pathData);
    expect(svg1.pathData.startsWith("M")).toBe(true);
    expect(svg1.pathData).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);
  });

  it("encodes realistic /r/<uuid>#<43-char-base64url> room URLs cleanly while preserving all ISO structural invariants", () => {
    const roomUrl =
      "https://portal.sterlingadvisory.com/r/550e8400-e29b-41d4-a716-446655440000#abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE";
    const matrix = assertStructuralInvariants(roomUrl);
    expect(matrix.version).toBeGreaterThanOrEqual(5);
    expect(matrix.version).toBeLessThanOrEqual(14);

    const svg = qrMatrixToSvgPath(matrix);
    expect(svg.viewBoxSize).toBe(matrix.size + 8);
    expect(svg.pathData.length).toBeGreaterThan(100);
  });

  it("handles dropbox slot deep-link URLs cleanly and rejects payloads exceeding V14 capacity", () => {
    const slotUrl =
      "https://gateward.dev/u/550e8400-e29b-41d4-a716-446655440000?slot=signed_engagement_letter";
    const matrix = assertStructuralInvariants(slotUrl);
    expect(matrix.version).toBeGreaterThanOrEqual(4);

    const oversized = "x".repeat(400);
    expect(() => encodeQrMatrix(oversized)).toThrow(/capacity/i);
  });
});
