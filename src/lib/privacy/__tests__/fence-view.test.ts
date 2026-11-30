import { describe, expect, it } from "vitest";
import {
  clampBandCenterRatio,
  computeFenceBandBounds,
  computeFenceTextTotalHeight,
  getFenceBandFraction,
  isFenceViewObscured,
  stepFenceBandRatio,
} from "@/lib/privacy/fence-view";

describe("Fence View geometry & focus-curtain helpers", () => {
  it("computes clamped reading band bounds for narrow, standard, and wide presets", () => {
    expect(getFenceBandFraction("narrow")).toBe(0.18);
    expect(getFenceBandFraction("standard")).toBe(0.28);
    expect(getFenceBandFraction("wide")).toBe(0.4);

    const mid = computeFenceBandBounds(500, 0.5, "standard");
    expect(mid.heightPx).toBe(140);
    expect(mid.topPx).toBe(180);
    expect(mid.bottomPx).toBe(320);

    const topClamped = computeFenceBandBounds(500, 0, "wide");
    expect(topClamped.topPx).toBe(0);
    expect(topClamped.bottomPx).toBe(200);
    expect(topClamped.heightPx).toBe(200);

    const bottomClamped = computeFenceBandBounds(500, 1, "narrow");
    expect(bottomClamped.bottomPx).toBe(500);
    expect(bottomClamped.topPx).toBe(410);
    expect(bottomClamped.heightPx).toBe(90);

    expect(clampBandCenterRatio(Number.NaN)).toBe(0.35);
    expect(clampBandCenterRatio(-0.4)).toBe(0);
    expect(clampBandCenterRatio(1.9)).toBe(1);
  });

  it("steps reading band position safely on keyboard navigation keys", () => {
    expect(stepFenceBandRatio(0.5, "ArrowUp")).toBeCloseTo(0.45, 5);
    expect(stepFenceBandRatio(0.5, "ArrowDown")).toBeCloseTo(0.55, 5);
    expect(stepFenceBandRatio(0.02, "ArrowUp")).toBe(0);
    expect(stepFenceBandRatio(0.98, "ArrowDown")).toBe(1);
    expect(stepFenceBandRatio(0.5, "PageUp")).toBeCloseTo(0.32, 5);
    expect(stepFenceBandRatio(0.5, "PageDown")).toBeCloseTo(0.68, 5);
    expect(stepFenceBandRatio(0.5, "Home")).toBe(0);
    expect(stepFenceBandRatio(0.5, "End")).toBe(1);
    expect(stepFenceBandRatio(0.5, "Enter")).toBeNull();
  });

  it("obscures view whenever window loses focus or document becomes hidden", () => {
    expect(isFenceViewObscured(true, false)).toBe(false);
    expect(isFenceViewObscured(false, false)).toBe(true);
    expect(isFenceViewObscured(true, true)).toBe(true);
    expect(isFenceViewObscured(false, true)).toBe(true);
  });

  it("computes deterministic total height for wrapped text lines", () => {
    const shortHeight = computeFenceTextTotalHeight(["hello", "world"], 820, 420);
    expect(shortHeight).toBe(420);

    const longLines = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}: secret payload`);
    const tallHeight = computeFenceTextTotalHeight(longLines, 820, 420);
    expect(tallHeight).toBeGreaterThan(420);
  });
});
