"use client";

import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { Button, Input } from "@/components/ui";
import {
  hasDrawnSignatureContent,
  MAX_TYPED_INITIALS_CHARS,
  renderSignatureCanvasToPngBytes,
  sanitizeTypedSignatureText,
  SIGNATURE_PAD_HEIGHT,
  SIGNATURE_PAD_WIDTH,
  type SignatureStampMode,
  type SignatureStroke,
  type SignatureStrokePoint,
} from "@/lib/privacy/signature-stamp";

export interface SignatureStampPadHandle {
  hasSignature: () => boolean;
  getMode: () => SignatureStampMode;
  exportPngBytes: () => Promise<Uint8Array<ArrayBuffer> | null>;
  clear: () => void;
}

interface SignatureStampPadProps {
  disabled?: boolean;
  padRef: React.RefObject<SignatureStampPadHandle | null>;
  onPresenceChange?: (hasContent: boolean) => void;
}

export function SignatureStampPad({
  disabled = false,
  padRef,
  onPresenceChange,
}: SignatureStampPadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<SignatureStampMode>("drawn");
  const [strokes, setStrokes] = useState<SignatureStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<SignatureStrokePoint[] | null>(
    null,
  );
  const [typedText, setTypedText] = useState("");

  const sanitizedTyped = sanitizeTypedSignatureText(typedText);
  const hasContent =
    mode === "drawn"
      ? hasDrawnSignatureContent(strokes)
      : sanitizedTyped.length > 0;

  useEffect(() => {
    onPresenceChange?.(hasContent);
  }, [hasContent, onPresenceChange]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = SIGNATURE_PAD_WIDTH;
    canvas.height = SIGNATURE_PAD_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, SIGNATURE_PAD_WIDTH, SIGNATURE_PAD_HEIGHT);

    // Subtle baseline guide
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(24, SIGNATURE_PAD_HEIGHT - 28);
    ctx.lineTo(SIGNATURE_PAD_WIDTH - 24, SIGNATURE_PAD_HEIGHT - 28);
    ctx.stroke();

    if (mode === "drawn") {
      ctx.strokeStyle = "#0A2540";
      ctx.fillStyle = "#0A2540";
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      const allStrokes = activeStroke ? [...strokes, activeStroke] : strokes;
      for (const stroke of allStrokes) {
        if (stroke.length === 0) continue;
        if (stroke.length === 1) {
          ctx.beginPath();
          ctx.arc(stroke[0]!.x, stroke[0]!.y, 1.5, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(stroke[0]!.x, stroke[0]!.y);
        for (let i = 1; i < stroke.length; i++) {
          ctx.lineTo(stroke[i]!.x, stroke[i]!.y);
        }
        ctx.stroke();
      }
    } else if (sanitizedTyped.length > 0) {
      ctx.fillStyle = "#0A2540";
      ctx.font = "italic 600 42px Georgia, 'Times New Roman', serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(
        sanitizedTyped,
        SIGNATURE_PAD_WIDTH / 2,
        SIGNATURE_PAD_HEIGHT - 38,
        SIGNATURE_PAD_WIDTH - 48,
      );
    }
  }, [mode, strokes, activeStroke, sanitizedTyped]);

  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  useImperativeHandle(
    padRef,
    () => ({
      hasSignature: () => hasContent,
      getMode: () => mode,
      exportPngBytes: async () => {
        if (!hasContent || !canvasRef.current) return null;
        return renderSignatureCanvasToPngBytes(canvasRef.current);
      },
      clear: () => {
        setStrokes([]);
        setActiveStroke(null);
        setTypedText("");
      },
    }),
    [hasContent, mode],
  );

  function toPadPoint(event: PointerEvent<HTMLCanvasElement>): SignatureStrokePoint {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? SIGNATURE_PAD_WIDTH / rect.width : 1;
    const scaleY = rect.height > 0 ? SIGNATURE_PAD_HEIGHT / rect.height : 1;
    return {
      x: Math.max(0, Math.min(SIGNATURE_PAD_WIDTH, (event.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(SIGNATURE_PAD_HEIGHT, (event.clientY - rect.top) * scaleY)),
    };
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || mode !== "drawn" || !canvasRef.current) return;
    canvasRef.current.setPointerCapture(event.pointerId);
    setActiveStroke([toPadPoint(event)]);
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || mode !== "drawn" || !activeStroke) return;
    const pt = toPadPoint(event);
    setActiveStroke((prev) => (prev ? [...prev, pt] : [pt]));
  }

  function handlePointerUp() {
    if (!activeStroke) return;
    if (activeStroke.length > 0) {
      setStrokes((prev) => [...prev, activeStroke]);
    }
    setActiveStroke(null);
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-elevated p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-fg">
          Visual signature or initials (optional)
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={mode === "drawn" ? "primary" : "outline"}
            disabled={disabled}
            onClick={() => setMode("drawn")}
          >
            Draw signature
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "typed" ? "primary" : "outline"}
            disabled={disabled}
            onClick={() => setMode("typed")}
          >
            Type initials
          </Button>
        </div>
      </div>

      {mode === "typed" && (
        <Input
          id="attest-typed-initials"
          label="Initials or full name stamp"
          maxLength={MAX_TYPED_INITIALS_CHARS}
          disabled={disabled}
          value={typedText}
          onChange={(e) => setTypedText(e.target.value)}
          placeholder="e.g., J.D. or Jane Doe"
        />
      )}

      <canvas
        ref={canvasRef}
        data-testid="attestation-signature-pad"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setActiveStroke(null)}
        className={`w-full max-w-[480px] touch-none rounded-md border border-border bg-white ${
          mode === "drawn" && !disabled ? "cursor-crosshair" : "cursor-default"
        }`}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <span>
          Flattened locally to PNG and hashed into the signed receipt.
        </span>
        <div className="flex items-center gap-1.5">
          {mode === "drawn" && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || strokes.length === 0}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
            >
              Undo stroke
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || !hasContent}
            onClick={() => {
              setStrokes([]);
              setActiveStroke(null);
              setTypedText("");
            }}
          >
            Clear stamp
          </Button>
        </div>
      </div>
    </div>
  );
}
