"use client";

import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Input,
  Textarea,
} from "@/components/ui";
import {
  type ReceiptVerificationResult,
  verifySignedReceipt,
} from "@/lib/receipts/verify";
import { buildSampleSignedReceipt } from "@/lib/verify/inspector";

export function ReceiptVerifierTab() {
  const [receiptJsonInput, setReceiptJsonInput] = useState("");
  const [receiptPubKeyInput, setReceiptPubKeyInput] = useState("");
  const [receiptResult, setReceiptResult] =
    useState<ReceiptVerificationResult | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  async function verifyText(rawJson: string) {
    setReceiptError(null);
    setReceiptResult(null);
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const res = await verifySignedReceipt(
        parsed,
        receiptPubKeyInput.trim() || null,
      );
      setReceiptResult(res);
    } catch (err) {
      setReceiptError(
        err instanceof Error
          ? err.message
          : "Receipt JSON could not be parsed.",
      );
    }
  }

  async function handleLoadSampleReceipt(tampered: boolean) {
    setReceiptError(null);
    try {
      const sample = await buildSampleSignedReceipt(tampered);
      setReceiptJsonInput(sample);
      await verifyText(sample);
    } catch (err) {
      setReceiptError(
        err instanceof Error
          ? err.message
          : "Sample receipt generation is unavailable in this browser.",
      );
    }
  }

  async function handleReceiptFileUpload(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setReceiptJsonInput(text);
    await verifyText(text);
  }

  return (
    <Card padding="md" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-fg">
            Offline Ed25519 Shredding Receipt Verifier
          </h2>
          <p className="mt-1 text-xs text-fg-secondary">
            Import or paste a downloaded{" "}
            <span className="font-mono text-fg">gateward-receipt-*.json</span>{" "}
            shredding receipt or{" "}
            <span className="font-mono text-fg">gateward-attestation-*.json</span>{" "}
            client approval certificate to verify Gateward&apos;s Ed25519 signature
            strictly inside your browser using native Web Crypto.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleLoadSampleReceipt(false)}
          >
            Valid Sample Receipt
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => void handleLoadSampleReceipt(true)}
          >
            Tampered Sample
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label
          htmlFor="receipt-json-file"
          className="font-mono text-[11px] font-medium tracking-wider text-muted uppercase"
        >
          Import Receipt .json:
        </label>
        <input
          id="receipt-json-file"
          type="file"
          accept=".json,application/json"
          onChange={(e) => void handleReceiptFileUpload(e)}
          className="w-full max-w-full text-xs text-fg-secondary file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:font-mono file:text-xs file:text-fg"
        />
      </div>

      <Input
        id="receipt-pubkey-override"
        type="text"
        label="Optional Override Public Key Base64URL (from /api/well-known/receipt-keys)"
        monospace
        value={receiptPubKeyInput}
        onChange={(e) => setReceiptPubKeyInput(e.target.value)}
        placeholder="Leave blank to verify against embedded envelope public_key"
      />

      <Textarea
        aria-label="Signed Gateward Receipt JSON"
        monospace
        rows={8}
        value={receiptJsonInput}
        onChange={(e) => setReceiptJsonInput(e.target.value)}
        placeholder='Paste signed { "receipt": ..., "algorithm": "Ed25519", "signature": ... } JSON here...'
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="font-mono text-[11px] text-muted">
          Supports gateward-receipt-v1, gateward-room-receipt-v1 &amp;
          gateward-attestation-v1 (Ed25519)
        </span>
        <Button
          type="button"
          variant="primary"
          size="md"
          disabled={receiptJsonInput.trim().length === 0}
          onClick={() => void verifyText(receiptJsonInput)}
        >
          Verify Ed25519 Receipt Locally
        </Button>
      </div>

      {receiptError && (
        <AlertBanner variant="danger">{receiptError}</AlertBanner>
      )}

      {receiptResult && (
        <AlertBanner
          variant={receiptResult.valid ? "success" : "danger"}
          title={
            receiptResult.valid
              ? `Ed25519 Signature Valid (${receiptResult.keyId ?? "unknown key"})`
              : "Ed25519 Receipt Verification Failed"
          }
          action={
            receiptResult.receiptType ? (
              <Badge variant={receiptResult.valid ? "accent" : "danger"} size="sm">
                {receiptResult.receiptType === "room"
                  ? "Exchange Room"
                  : receiptResult.receiptType === "attestation"
                    ? "Attestation"
                    : "Transfer"}
              </Badge>
            ) : undefined
          }
        >
          <span className="block min-w-0 break-all font-mono text-[11px]">
            {receiptResult.valid
              ? receiptResult.roomId
                ? `Verified room_id: ${receiptResult.roomId}`
                : receiptResult.receiptType === "attestation"
                  ? `Verified transfer_id: ${receiptResult.transferId ?? "n/a"} · sha256: ${receiptResult.payloadSha256Hex ?? "n/a"}${receiptResult.signatureSha256Hex ? ` · sig_sha256: ${receiptResult.signatureSha256Hex}` : ""}`
                  : `Verified transfer_id: ${receiptResult.transferId ?? "n/a"}`
              : receiptResult.reason}
          </span>
        </AlertBanner>
      )}
    </Card>
  );
}
