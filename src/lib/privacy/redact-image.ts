/**
 * 100% browser-local image/scan redactor and EXIF/GPS metadata stripper
 * using native HTML5 Canvas 2D (`toBlob()` flattening destroys original pixels).
 */

export const REDACTABLE_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export type RedactableImageMime = (typeof REDACTABLE_IMAGE_MIMES)[number];

export interface NormalizedRedactionBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface NormalizedPoint {
  readonly x: number;
  readonly y: number;
}

export interface BoundingRectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const MIME_BY_EXTENSION: Record<string, RedactableImageMime> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function resolveRedactableImageMime(
  file: Pick<File, "name" | "type">,
): RedactableImageMime | null {
  const rawType = file.type.trim().toLowerCase().split(";")[0] ?? "";
  if ((REDACTABLE_IMAGE_MIMES as readonly string[]).includes(rawType)) {
    return rawType as RedactableImageMime;
  }
  const dotIdx = file.name.lastIndexOf(".");
  if (dotIdx !== -1) {
    const ext = file.name.slice(dotIdx).toLowerCase();
    return MIME_BY_EXTENSION[ext] ?? null;
  }
  return null;
}

export function isRedactableImageFile(
  file: Pick<File, "name" | "type">,
): boolean {
  return resolveRedactableImageMime(file) !== null;
}

export function clientPointToNormalized(
  clientX: number,
  clientY: number,
  rect: BoundingRectLike,
): NormalizedPoint {
  const safeW = rect.width > 0 ? rect.width : 1;
  const safeH = rect.height > 0 ? rect.height : 1;
  return {
    x: clampUnit((clientX - rect.left) / safeW),
    y: clampUnit((clientY - rect.top) / safeH),
  };
}

export function clampBox(box: NormalizedRedactionBox): NormalizedRedactionBox {
  const x = clampUnit(box.x);
  const y = clampUnit(box.y);
  const width = Math.max(0, Math.min(1 - x, box.width));
  const height = Math.max(0, Math.min(1 - y, box.height));
  return { x, y, width, height };
}

export function normalizeDragRect(
  start: NormalizedPoint,
  end: NormalizedPoint,
  minSpan = 0.008,
): NormalizedRedactionBox | null {
  const sx = clampUnit(start.x);
  const sy = clampUnit(start.y);
  const ex = clampUnit(end.x);
  const ey = clampUnit(end.y);

  const x = Math.min(sx, ex);
  const y = Math.min(sy, ey);
  const width = Math.abs(ex - sx);
  const height = Math.abs(ey - sy);

  if (width < minSpan || height < minSpan) {
    return null;
  }

  return clampBox({ x, y, width, height });
}

interface LoadedImageSource {
  readonly width: number;
  readonly height: number;
  readonly drawToCanvas: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  readonly dispose: () => void;
}

/**
 * Decodes an image while honoring EXIF orientation (`imageOrientation: "from-image"`)
 * so portrait phone photos never rotate unexpectedly when redacting.
 */
export async function loadOrientedImageSource(
  file: File,
): Promise<LoadedImageSource> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawToCanvas: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        dispose: () => {
          bitmap.close();
        },
      };
    } catch {
      // Fall back to HTMLImageElement if imageOrientation option is unsupported.
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Unable to decode selected image."));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      drawToCanvas: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      dispose: () => {
        URL.revokeObjectURL(objectUrl);
      },
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Flattens an image + opaque redaction boxes onto an offscreen full-resolution Canvas,
 * permanently destroying covered pixels and stripping all EXIF/GPS metadata.
 */
export async function renderRedactedImageFile(
  file: File,
  boxes: readonly NormalizedRedactionBox[],
): Promise<File> {
  const outputMime = resolveRedactableImageMime(file);
  if (!outputMime) {
    throw new Error("Only PNG, JPEG, and WebP images support local redaction.");
  }

  const source = await loadOrientedImageSource(file);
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

    ctx.fillStyle = "#0A2540";
    for (const rawBox of boxes) {
      const box = clampBox(rawBox);
      if (box.width <= 0 || box.height <= 0) continue;
      const x0 = Math.floor(box.x * width);
      const y0 = Math.floor(box.y * height);
      const x1 = Math.ceil((box.x + box.width) * width);
      const y1 = Math.ceil((box.y + box.height) * height);
      ctx.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    }

    const quality = outputMime === "image/png" ? undefined : 0.92;
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error("Failed to export redacted image."));
        },
        outputMime,
        quality,
      );
    });

    return new File([blob], file.name, {
      type: outputMime,
      lastModified: Date.now(),
    });
  } finally {
    source.dispose();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Re-encodes an image cleanly via Canvas 2D with zero boxes to strip EXIF/GPS tags.
 */
export async function stripImageExif(file: File): Promise<File> {
  return renderRedactedImageFile(file, []);
}
