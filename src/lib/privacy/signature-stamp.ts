import {
  ATTESTATION_SIG_MAX_PNG_BYTES,
  computeBytesSha256Hex,
} from "@/lib/crypto";
import { assembleImagesToPdf } from "@/lib/privacy/pdf-writer";
import { loadOrientedImageSource } from "@/lib/privacy/redact-image";
import type { SignedAttestationEnvelope } from "@/lib/receipts/verify";

export type SignatureStampMode = "drawn" | "typed";

export interface SignatureStrokePoint {
  readonly x: number;
  readonly y: number;
}

export type SignatureStroke = readonly SignatureStrokePoint[];

export const SIGNATURE_PAD_WIDTH = 480;
export const SIGNATURE_PAD_HEIGHT = 140;
export const MAX_TYPED_INITIALS_CHARS = 24;

export function sanitizeTypedSignatureText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TYPED_INITIALS_CHARS);
}

export function hasDrawnSignatureContent(
  strokes: readonly SignatureStroke[],
): boolean {
  return strokes.some((stroke) => stroke.length >= 1);
}

export async function computeSignatureStampSha256Hex(
  pngBytes: Uint8Array,
): Promise<string> {
  return computeBytesSha256Hex(pngBytes);
}

export async function renderSignatureCanvasToPngBytes(
  canvas: HTMLCanvasElement,
): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error("Failed to export signature stamp image."));
      },
      "image/png",
    );
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.byteLength > ATTESTATION_SIG_MAX_PNG_BYTES) {
    bytes.fill(0);
    throw new Error(
      `Signature stamp exceeds maximum ${ATTESTATION_SIG_MAX_PNG_BYTES} bytes.`,
    );
  }
  return bytes;
}

function wrapMonoText(text: string, maxChars: number): string[] {
  if (!text) return [""];
  const lines: string[] = [];
  for (let i = 0; i < text.length; i += maxChars) {
    lines.push(text.slice(i, i + maxChars));
  }
  return lines;
}

function wrapProseText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = words[0]!;
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]!}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i]!;
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Renders a crisp single-page US Letter verification certificate (1275 x 1650 px)
 * via Canvas 2D and packs it into a metadata-free PDF using `assembleImagesToPdf`.
 */
export async function renderAttestationReceiptPdf(params: {
  envelope: SignedAttestationEnvelope;
  signaturePngBlob?: Blob | null;
}): Promise<Uint8Array<ArrayBuffer>> {
  const width = 1275;
  const height = 1650;
  const canvas = document.createElement("canvas");
  let tempJpegBytes: Uint8Array<ArrayBuffer> | null = null;
  let loadedStamp: Awaited<ReturnType<typeof loadOrientedImageSource>> | null =
    null;

  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context is unavailable in this browser.");
    }

    const { envelope, signaturePngBlob } = params;
    const { receipt } = envelope;

    // Crisp Light canvas background & elevated card
    ctx.fillStyle = "#F7F9FC";
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(64, 64, width - 128, height - 128);
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 2;
    ctx.strokeRect(64, 64, width - 128, height - 128);

    // Indigo header accent bar
    ctx.fillStyle = "#4F46E5";
    ctx.fillRect(64, 64, width - 128, 12);

    const leftX = 112;
    const contentWidth = width - 224;
    let y = 136;

    // Title & certificate format
    ctx.fillStyle = "#4F46E5";
    ctx.font =
      "600 18px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("Gateward · Cryptographic Verification Receipt", leftX, y);
    y += 42;

    ctx.fillStyle = "#0A2540";
    ctx.font =
      "700 34px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("Signed Delivery Attestation Certificate", leftX, y);
    y += 30;

    ctx.fillStyle = "#475569";
    ctx.font =
      "400 17px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(
      `Certificate version: ${receipt.version} (${envelope.algorithm})`,
      leftX,
      y,
    );
    y += 28;

    ctx.strokeStyle = "#E2E8F0";
    ctx.beginPath();
    ctx.moveTo(leftX, y);
    ctx.lineTo(leftX + contentWidth, y);
    ctx.stroke();
    y += 36;

    const drawField = (label: string, value: string, mono = false) => {
      ctx.fillStyle = "#475569";
      ctx.font =
        "600 16px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(label, leftX, y);
      y += 26;

      ctx.fillStyle = "#0A2540";
      ctx.font = mono
        ? "500 16px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
        : "500 18px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
      const lines = mono
        ? wrapMonoText(value, 74)
        : wrapProseText(ctx, value, contentWidth);
      for (const line of lines) {
        ctx.fillText(line, leftX, y);
        y += 24;
      }
      y += 14;
    };

    const stepNum = receipt.attestation_step ?? 1;
    const reqCount = receipt.required_attestation_count ?? 1;

    drawField("Transfer ID", receipt.transfer_id, true);
    drawField(
      "Signer & Confirmation Step",
      `${receipt.signer_label ?? "Unnamed recipient"} · Step ${stepNum} of ${reqCount}`,
    );
    drawField("Attested At (UTC)", receipt.attested_at, true);
    drawField("Attestation Statement", receipt.statement_text);
    drawField("Payload Digest (SHA-256)", receipt.payload_sha256_hex, true);
    if (receipt.previous_attestation_hash) {
      drawField(
        "Previous Chain Attestation Hash",
        receipt.previous_attestation_hash,
        true,
      );
    }

    // Visual Signature Stamp section
    ctx.strokeStyle = "#E2E8F0";
    ctx.beginPath();
    ctx.moveTo(leftX, y);
    ctx.lineTo(leftX + contentWidth, y);
    ctx.stroke();
    y += 34;

    ctx.fillStyle = "#0A2540";
    ctx.font =
      "600 20px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("Visual Signature / Initials Stamp", leftX, y);
    y += 26;

    if (signaturePngBlob) {
      const sigFile = new File([signaturePngBlob], "signature-stamp.png", {
        type: "image/png",
      });
      loadedStamp = await loadOrientedImageSource(sigFile);
      const boxW = 480;
      const boxH = 140;
      ctx.fillStyle = "#F7F9FC";
      ctx.fillRect(leftX, y, boxW, boxH);
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 2;
      ctx.strokeRect(leftX, y, boxW, boxH);
      ctx.save();
      ctx.translate(leftX, y);
      loadedStamp.drawToCanvas(ctx, boxW, boxH);
      ctx.restore();

      y += boxH + 26;
      if (receipt.signature_sha256_hex) {
        drawField(
          `Signature Stamp SHA-256 (${receipt.signature_mode ?? "drawn"})`,
          receipt.signature_sha256_hex,
          true,
        );
      }
    } else if (receipt.signature_sha256_hex) {
      drawField(
        `Signature Stamp SHA-256 (${receipt.signature_mode ?? "drawn"})`,
        receipt.signature_sha256_hex,
        true,
      );
      ctx.fillStyle = "#475569";
      ctx.font =
        "400 16px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(
        "Visual signature stamp is end-to-end encrypted to the sender vault key (or hash-only commitment).",
        leftX,
        y,
      );
      y += 34;
    } else {
      ctx.fillStyle = "#475569";
      ctx.font =
        "400 16px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(
        "Text confirmation only (no visual signature stamp attached).",
        leftX,
        y,
      );
      y += 34;
    }

    // Ed25519 Signature block
    ctx.strokeStyle = "#E2E8F0";
    ctx.beginPath();
    ctx.moveTo(leftX, y);
    ctx.lineTo(leftX + contentWidth, y);
    ctx.stroke();
    y += 34;

    drawField("Ed25519 Signing Key ID", envelope.key_id, true);
    drawField("Ed25519 Signature (Base64URL)", envelope.signature, true);

    // Footer
    ctx.fillStyle = "#475569";
    ctx.font =
      "400 15px system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(
      "Offline verification: import the matching gateward-attestation-*.json file at gateward.dev/verify",
      leftX,
      height - 104,
    );

    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error("Failed to encode receipt certificate."));
        },
        "image/jpeg",
        0.92,
      );
    });
    tempJpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
    return assembleImagesToPdf([
      {
        jpegBytes: tempJpegBytes,
        widthPx: width,
        heightPx: height,
      },
    ]);
  } finally {
    loadedStamp?.dispose();
    if (tempJpegBytes) {
      tempJpegBytes.fill(0);
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}
