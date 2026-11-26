import type { CanonicalImageMime } from "@/lib/preview/policy";
import { loadOrientedImageSource } from "@/lib/privacy/redact-image";

/**
 * Formats a concise timestamped watermark deterrent string rendered locally in the browser.
 */
export function formatPreviewWatermarkLabel(
  transferId: string,
  revealedAtIso?: string,
): string {
  const shortId =
    transferId.length > 16 ? `${transferId.slice(0, 12)}...` : transferId;
  const parsed = revealedAtIso ? new Date(revealedAtIso) : new Date();
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const isoStamp = safeDate.toISOString().slice(0, 16).replace("T", " ");
  return `GATEWARD · ${shortId} · ${isoStamp} UTC`;
}

/**
 * Composites a diagonal translucent watermark directly onto a RAM image Blob
 * using HTML5 Canvas 2D so downloaded/copied canvas frames carry the deterrent
 * while zero pixels ever leave the browser.
 */
export async function bakeImagePreviewWatermark(
  sourceBlob: Blob,
  canonicalMimeType: CanonicalImageMime,
  watermarkLabel: string,
): Promise<Blob> {
  const inputFile = new File([sourceBlob], "preview", {
    type: canonicalMimeType,
  });
  const source = await loadOrientedImageSource(inputFile);
  const canvas = document.createElement("canvas");
  try {
    const width = Math.max(1, source.width);
    const height = Math.max(1, source.height);
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context is unavailable in this browser.");
    }

    source.drawToCanvas(ctx, width, height);

    const fontPx = Math.max(12, Math.min(28, Math.round(Math.min(width, height) * 0.032)));
    const tileStepX = Math.max(260, fontPx * 18);
    const tileStepY = Math.max(130, fontPx * 7);

    ctx.save();
    ctx.font = `600 ${fontPx}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.textBaseline = "middle";
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-Math.PI / 7);

    const diagonal = Math.ceil(Math.hypot(width, height));
    for (let y = -diagonal; y <= diagonal; y += tileStepY) {
      for (let x = -diagonal; x <= diagonal; x += tileStepX) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
        ctx.fillText(watermarkLabel, x + 1, y + 1);
        ctx.fillStyle = "rgba(10, 37, 64, 0.16)";
        ctx.fillText(watermarkLabel, x, y);
      }
    }
    ctx.restore();

    const quality = canonicalMimeType === "image/png" ? undefined : 0.92;
    const outputBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), canonicalMimeType, quality);
    });

    if (!outputBlob) {
      throw new Error("Failed to render watermarked image preview.");
    }
    return outputBlob;
  } finally {
    source.dispose();
    canvas.width = 0;
    canvas.height = 0;
  }
}
