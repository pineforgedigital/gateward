import { describe, expect, it } from "vitest";
import {
  clampBox,
  clientPointToNormalized,
  isRedactableImageFile,
  normalizeDragRect,
  resolveRedactableImageMime,
} from "../redact-image";
import { formatPreviewWatermarkLabel } from "../watermark";

describe("redact-image geometry & MIME helpers", () => {
  it("recognizes redactable image formats (PNG, JPEG, WebP) and skips PDFs/CSVs", () => {
    expect(
      isRedactableImageFile(new File(["x"], "id.png", { type: "image/png" })),
    ).toBe(true);
    expect(
      isRedactableImageFile(new File(["x"], "scan.JPG", { type: "" })),
    ).toBe(true);
    expect(
      resolveRedactableImageMime(new File(["x"], "doc.webp", { type: "image/webp" })),
    ).toBe("image/webp");
    expect(
      isRedactableImageFile(new File(["x"], "contract.pdf", { type: "application/pdf" })),
    ).toBe(false);
    expect(
      isRedactableImageFile(new File(["x"], "data.csv", { type: "text/csv" })),
    ).toBe(false);
  });

  it("maps client pointer coordinates into clamped normalized [0, 1] space", () => {
    const rect = { left: 100, top: 50, width: 200, height: 100 };

    expect(clientPointToNormalized(150, 75, rect)).toEqual({
      x: 0.25,
      y: 0.25,
    });
    expect(clientPointToNormalized(50, 200, rect)).toEqual({
      x: 0,
      y: 1,
    });
  });

  it("normalizes drag rectangles in any drag direction and filters tiny micro-clicks", () => {
    const reversed = normalizeDragRect(
      { x: 0.8, y: 0.7 },
      { x: 0.2, y: 0.3 },
    );
    expect(reversed).toEqual({
      x: 0.2,
      y: 0.3,
      width: expect.closeTo(0.6, 5),
      height: expect.closeTo(0.4, 5),
    });

    const tinyClick = normalizeDragRect(
      { x: 0.5, y: 0.5 },
      { x: 0.502, y: 0.501 },
    );
    expect(tinyClick).toBeNull();
  });

  it("clamps redaction boxes within unit bounds", () => {
    const clamped = clampBox({ x: 0.9, y: -0.1, width: 0.5, height: 1.5 });
    expect(clamped.x).toBe(0.9);
    expect(clamped.y).toBe(0);
    expect(clamped.width).toBeCloseTo(0.1, 5);
    expect(clamped.height).toBeCloseTo(1, 5);
  });

  it("formats timestamped browser watermark deterrent labels deterministically", () => {
    const label = formatPreviewWatermarkLabel(
      "gw-transfer-987654",
      "2026-11-26T20:15:00.000Z",
    );
    expect(label).toBe("GATEWARD · gw-transfer-... · 2026-11-26 20:15 UTC");
  });
});
