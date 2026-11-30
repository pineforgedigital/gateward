export type FenceBandPreset = "narrow" | "standard" | "wide";

export interface FenceBandBounds {
  readonly topPx: number;
  readonly bottomPx: number;
  readonly heightPx: number;
  readonly centerRatio: number;
}

const BAND_FRACTIONS: Record<FenceBandPreset, number> = {
  narrow: 0.18,
  standard: 0.28,
  wide: 0.4,
};

export function getFenceBandFraction(preset: FenceBandPreset): number {
  return BAND_FRACTIONS[preset];
}

export function clampBandCenterRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.35;
  return Math.max(0, Math.min(1, ratio));
}

export function computeFenceBandBounds(
  canvasHeight: number,
  centerRatio: number,
  preset: FenceBandPreset = "standard",
): FenceBandBounds {
  const safeHeight =
    Number.isFinite(canvasHeight) && canvasHeight > 0 ? canvasHeight : 1;
  const clampedRatio = clampBandCenterRatio(centerRatio);
  const bandHeight = Math.max(
    1,
    Math.min(safeHeight, Math.round(safeHeight * BAND_FRACTIONS[preset])),
  );
  const rawTop = Math.round(clampedRatio * safeHeight - bandHeight / 2);
  const topPx = Math.max(0, Math.min(safeHeight - bandHeight, rawTop));
  const bottomPx = Math.min(safeHeight, topPx + bandHeight);

  return {
    topPx,
    bottomPx,
    heightPx: bottomPx - topPx,
    centerRatio: clampedRatio,
  };
}

export function stepFenceBandRatio(
  currentRatio: number,
  key: string,
): number | null {
  const safeCurrent = clampBandCenterRatio(currentRatio);
  switch (key) {
    case "ArrowUp":
      return clampBandCenterRatio(safeCurrent - 0.05);
    case "ArrowDown":
      return clampBandCenterRatio(safeCurrent + 0.05);
    case "PageUp":
      return clampBandCenterRatio(safeCurrent - 0.18);
    case "PageDown":
      return clampBandCenterRatio(safeCurrent + 0.18);
    case "Home":
      return 0;
    case "End":
      return 1;
    default:
      return null;
  }
}

export function isFenceViewObscured(
  windowFocused: boolean,
  documentHidden: boolean,
): boolean {
  return !windowFocused || documentHidden;
}

/**
 * Overwrites the entire Canvas 2D surface with an opaque privacy shield
 * so no underlying document pixels remain while the window is unfocused or hidden.
 */
export function drawFencePrivacyShield(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  message = "Protected view paused while window is inactive",
): void {
  ctx.save();
  ctx.fillStyle = "#0A2540";
  ctx.fillRect(0, 0, width, height);

  const cardW = Math.min(Math.max(240, width - 48), 440);
  const cardH = 88;
  const cardX = Math.round((width - cardW) / 2);
  const cardY = Math.round((height - cardH) / 2);

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(cardX, cardY, cardW, cardH);
  ctx.strokeStyle = "#4F46E5";
  ctx.lineWidth = 2;
  ctx.strokeRect(cardX, cardY, cardW, cardH);

  ctx.fillStyle = "#0A2540";
  ctx.font = "600 14px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(message, Math.round(width / 2), cardY + 34, cardW - 24);

  ctx.fillStyle = "#475569";
  ctx.font = "400 12px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(
    "Click or focus this window to resume Fence View",
    Math.round(width / 2),
    cardY + 58,
    cardW - 24,
  );
  ctx.restore();
}

/**
 * Renders the top and bottom Fence View focus curtains directly on Canvas 2D.
 */
export function drawFenceCurtainOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bounds: FenceBandBounds,
  mode: "over-content" | "cutout-overlay",
): void {
  ctx.save();
  if (mode === "cutout-overlay") {
    ctx.clearRect(0, 0, width, height);
  }

  ctx.fillStyle = "rgba(10, 37, 64, 0.94)";
  if (bounds.topPx > 0) {
    ctx.fillRect(0, 0, width, bounds.topPx);
  }
  if (bounds.bottomPx < height) {
    ctx.fillRect(0, bounds.bottomPx, width, height - bounds.bottomPx);
  }

  ctx.strokeStyle = "#4F46E5";
  ctx.lineWidth = 2;
  if (bounds.topPx > 0) {
    ctx.beginPath();
    ctx.moveTo(0, bounds.topPx);
    ctx.lineTo(width, bounds.topPx);
    ctx.stroke();
  }
  if (bounds.bottomPx < height) {
    ctx.beginPath();
    ctx.moveTo(0, bounds.bottomPx);
    ctx.lineTo(width, bounds.bottomPx);
    ctx.stroke();
  }
  ctx.restore();
}

function wrapMonospaceLine(line: string, maxChars: number): string[] {
  if (line.length <= maxChars) return [line];
  const out: string[] = [];
  for (let i = 0; i < line.length; i += maxChars) {
    out.push(line.slice(i, i + maxChars));
  }
  return out;
}

export function computeFenceTextTotalHeight(
  lines: readonly string[],
  width: number,
  viewportHeight: number,
): number {
  const paddingX = 20;
  const paddingY = 18;
  const lineHeight = 19;
  const charWidth = 7.4;
  const maxChars = Math.max(
    24,
    Math.floor((width - paddingX * 2 - 44) / charWidth),
  );
  let rowCount = 0;
  for (let i = 0; i < lines.length; i++) {
    rowCount += wrapMonospaceLine(lines[i] ?? "", maxChars).length;
  }
  return Math.max(viewportHeight, paddingY * 2 + rowCount * lineHeight);
}

/**
 * Renders text lines (or secrets) directly onto Canvas 2D with optional watermark
 * and applies Fence View curtains or privacy shield.
 */
export function drawFenceTextCanvas(
  ctx: CanvasRenderingContext2D,
  lines: readonly string[],
  options: {
    width: number;
    height: number;
    scrollOffsetPx: number;
    watermarkLabel?: string | null;
    bounds: FenceBandBounds;
    obscured: boolean;
  },
): { totalContentHeight: number } {
  const { width, height, scrollOffsetPx, watermarkLabel, bounds, obscured } =
    options;

  if (obscured) {
    drawFencePrivacyShield(ctx, width, height);
    return { totalContentHeight: height };
  }

  ctx.save();
  ctx.fillStyle = "#F7F9FC";
  ctx.fillRect(0, 0, width, height);

  const paddingX = 20;
  const paddingY = 18;
  const lineHeight = 19;
  const charWidth = 7.4;
  const maxChars = Math.max(
    24,
    Math.floor((width - paddingX * 2 - 44) / charWidth),
  );

  const wrapped: Array<{ lineNum: number | null; text: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = wrapMonospaceLine(lines[i] ?? "", maxChars);
    for (let p = 0; p < parts.length; p++) {
      wrapped.push({
        lineNum: p === 0 ? i + 1 : null,
        text: parts[p] ?? "",
      });
    }
  }

  const totalContentHeight = Math.max(
    height,
    paddingY * 2 + wrapped.length * lineHeight,
  );
  const safeScroll = Math.max(
    0,
    Math.min(Math.max(0, totalContentHeight - height), scrollOffsetPx),
  );

  ctx.font =
    "400 12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  ctx.textBaseline = "top";

  for (let idx = 0; idx < wrapped.length; idx++) {
    const y = paddingY + idx * lineHeight - safeScroll;
    if (y + lineHeight < 0 || y > height) continue;
    const row = wrapped[idx]!;
    if (row.lineNum !== null) {
      ctx.fillStyle = "#64748B";
      ctx.textAlign = "right";
      ctx.fillText(String(row.lineNum), paddingX + 28, y);
    }
    ctx.fillStyle = "#0A2540";
    ctx.textAlign = "left";
    ctx.fillText(row.text, paddingX + 40, y);
  }

  if (watermarkLabel) {
    ctx.save();
    ctx.font =
      "600 13px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
    ctx.textBaseline = "middle";
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-Math.PI / 7);
    const diag = Math.ceil(Math.hypot(width, height));
    for (let y = -diag; y <= diag; y += 110) {
      for (let x = -diag; x <= diag; x += 260) {
        ctx.fillStyle = "rgba(10, 37, 64, 0.13)";
        ctx.fillText(watermarkLabel, x, y);
      }
    }
    ctx.restore();
  }

  drawFenceCurtainOverlay(ctx, width, height, bounds, "over-content");
  ctx.restore();
  return { totalContentHeight };
}
