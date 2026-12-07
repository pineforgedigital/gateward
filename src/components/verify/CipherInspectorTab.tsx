"use client";

import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Checkbox,
  Input,
  Textarea,
} from "@/components/ui";
import {
  buildChunkAad,
  decryptChunk,
  deriveTransferKeys,
  encodeBase64Url,
  encryptChunk,
  generateMasterTransferKey,
  generateServerKeyShare,
} from "@/lib/crypto";
import { deriveSplitPinKeys, generatePinSalt } from "@/lib/crypto/pin";
import { formatBytes } from "@/lib/transfers/format";
import {
  bytesToHex,
  flipByteAt,
  VERIFY_LAB_MAX_BYTES,
} from "@/lib/verify/inspector";

type LabDeliveryMode = "magic_link" | "split_key_email";

interface CipherRunState {
  transferUuid: string;
  mode: LabDeliveryMode;
  pinEnabled: boolean;
  keyA: string;
  keyB: string | null;
  pinSaltB64: string | null;
  ivHex: string;
  tagHex: string;
  aadHex: string;
  ciphertextHex: string;
  authenticWire: Uint8Array<ArrayBuffer>;
  activeWire: Uint8Array<ArrayBuffer>;
  tampered: boolean;
  payloadKey: CryptoKey;
  sourceLabel: string;
  sourceByteLength: number;
}

interface DecryptOutcome {
  ok: boolean;
  message: string;
  recoveredPreview?: string;
}

const DEFAULT_SAMPLE_TEXT =
  '{"db_host":"prod-pg.internal","db_password":"correct-horse-battery-staple","ttl":"burn_after_view"}';

export function CipherInspectorTab() {
  const [sampleText, setSampleText] = useState(DEFAULT_SAMPLE_TEXT);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mode, setMode] = useState<LabDeliveryMode>("split_key_email");
  const [pinEnabled, setPinEnabled] = useState(false);
  const [pinInput, setPinInput] = useState("482910");
  const [cipherRun, setCipherRun] = useState<CipherRunState | null>(null);
  const [decryptOutcome, setDecryptOutcome] = useState<DecryptOutcome | null>(
    null,
  );
  const [cipherError, setCipherError] = useState<string | null>(null);
  const [isEncrypting, setIsEncrypting] = useState(false);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    setCipherError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > VERIFY_LAB_MAX_BYTES) {
      setCipherError(
        `Inspector file cap is ${formatBytes(VERIFY_LAB_MAX_BYTES)} so hex inspection stays instant.`,
      );
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  }

  async function runDecryptAttempt(
    run: CipherRunState,
    wire: Uint8Array<ArrayBuffer>,
  ) {
    try {
      const plaintext = await decryptChunk({
        ciphertext: wire,
        payloadKey: run.payloadKey,
        transferUuid: run.transferUuid,
        chunkIndex: 0,
        isLastChunk: true,
      });
      const preview = new TextDecoder().decode(plaintext.subarray(0, 240));
      setDecryptOutcome({
        ok: true,
        message:
          "AES-256-GCM 128-bit AEAD tag verified cleanly in Web Crypto RAM.",
        recoveredPreview:
          plaintext.byteLength > 240 ? `${preview}…` : preview,
      });
    } catch {
      setDecryptOutcome({
        ok: false,
        message:
          "AES-256-GCM AEAD authentication rejected! Ciphertext, IV, AAD, or tag does not match.",
      });
    }
  }

  async function handleEncryptInspect() {
    setIsEncrypting(true);
    setCipherError(null);
    setDecryptOutcome(null);

    try {
      if (pinEnabled && pinInput.trim().length < 4) {
        throw new Error("Enter at least 4 characters for the demo 2FA PIN.");
      }

      const plaintext = selectedFile
        ? new Uint8Array(await selectedFile.arrayBuffer())
        : new TextEncoder().encode(sampleText);

      const transferUuid = globalThis.crypto.randomUUID();
      const mtk = generateMasterTransferKey();
      const serverKeyShare =
        mode === "split_key_email" ? generateServerKeyShare() : undefined;

      let pinSalt: Uint8Array<ArrayBuffer> | undefined;
      let pinKey: Uint8Array<ArrayBuffer> | undefined;
      if (pinEnabled) {
        pinSalt = generatePinSalt();
        const derivedPin = await deriveSplitPinKeys(pinInput.trim(), pinSalt);
        pinKey = derivedPin.pinKey;
      }

      const { payloadKey } = await deriveTransferKeys(
        mtk,
        transferUuid,
        pinKey,
        serverKeyShare,
      );

      const wire = await encryptChunk({
        plaintext,
        payloadKey,
        transferUuid,
        chunkIndex: 0,
        isLastChunk: true,
      });

      const aad = buildChunkAad(transferUuid, 0, true);
      const ivBytes = wire.subarray(0, 12);
      const tagBytes = wire.subarray(wire.byteLength - 16);
      const bodyCipherBytes = wire.subarray(12, wire.byteLength - 16);

      const nextRun: CipherRunState = {
        transferUuid,
        mode,
        pinEnabled,
        keyA: encodeBase64Url(mtk),
        keyB: serverKeyShare ? encodeBase64Url(serverKeyShare) : null,
        pinSaltB64: pinSalt ? encodeBase64Url(pinSalt) : null,
        ivHex: bytesToHex(ivBytes, 12),
        tagHex: bytesToHex(tagBytes, 16),
        aadHex: bytesToHex(aad, aad.byteLength),
        ciphertextHex: bytesToHex(bodyCipherBytes, 48),
        authenticWire: wire,
        activeWire: wire,
        tampered: false,
        payloadKey,
        sourceLabel: selectedFile ? selectedFile.name : "Inline UTF-8 secret",
        sourceByteLength: plaintext.byteLength,
      };

      setCipherRun(nextRun);
      await runDecryptAttempt(nextRun, wire);
    } catch (error) {
      setCipherError(
        error instanceof Error
          ? error.message
          : "Encryption inspection failed.",
      );
    } finally {
      setIsEncrypting(false);
    }
  }

  async function handleTamperByte() {
    if (!cipherRun) return;
    const flipOffset = Math.min(12, cipherRun.authenticWire.byteLength - 1);
    const tamperedWire = flipByteAt(cipherRun.authenticWire, flipOffset);
    const bodyBytes = tamperedWire.subarray(
      12,
      Math.max(12, tamperedWire.byteLength - 16),
    );
    const updatedRun: CipherRunState = {
      ...cipherRun,
      activeWire: tamperedWire,
      tampered: true,
      ciphertextHex: bytesToHex(bodyBytes, 48),
    };
    setCipherRun(updatedRun);
    await runDecryptAttempt(updatedRun, tamperedWire);
  }

  async function handleRestoreAuthentic() {
    if (!cipherRun) return;
    const bodyBytes = cipherRun.authenticWire.subarray(
      12,
      Math.max(12, cipherRun.authenticWire.byteLength - 16),
    );
    const updatedRun: CipherRunState = {
      ...cipherRun,
      activeWire: cipherRun.authenticWire,
      tampered: false,
      ciphertextHex: bytesToHex(bodyBytes, 48),
    };
    setCipherRun(updatedRun);
    await runDecryptAttempt(updatedRun, cipherRun.authenticWire);
  }

  return (
    <div className="space-y-6">
      <Card padding="md">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <Textarea
              id="verify-sample-text"
              label="Sample Secret Payload (Runs 100% in Local Browser RAM)"
              monospace
              rows={4}
              disabled={selectedFile !== null}
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
            />

            <div className="space-y-1.5">
              <label
                htmlFor="verify-sample-file"
                className="block font-mono text-[11px] font-medium tracking-wider text-muted uppercase"
              >
                Or Pick a Small Local File (&le; 1 MiB)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="verify-sample-file"
                  type="file"
                  onChange={handleFileSelect}
                  className="w-full text-xs text-fg-secondary file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:font-mono file:text-xs file:text-fg"
                />
                {selectedFile && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedFile(null)}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <fieldset className="space-y-1.5">
              <legend className="font-mono text-[11px] font-medium tracking-wider text-muted uppercase">
                Key Transport Mode
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setMode("split_key_email")}
                  className={`cursor-pointer rounded-lg border px-3 py-2.5 text-left text-xs transition-colors ${
                    mode === "split_key_email"
                      ? "border-accent bg-accent/10 text-fg"
                      : "border-warm-border bg-warm-canvas text-fg-secondary hover:border-border-strong"
                  }`}
                >
                  <div className="font-semibold text-accent">
                    Split-Key (KeyA || KeyB)
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">
                    HKDF combines fragment + server OTP share
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setMode("magic_link")}
                  className={`cursor-pointer rounded-lg border px-3 py-2.5 text-left text-xs transition-colors ${
                    mode === "magic_link"
                      ? "border-accent bg-accent/10 text-fg"
                      : "border-warm-border bg-warm-canvas text-fg-secondary hover:border-border-strong"
                  }`}
                >
                  <div className="font-semibold text-accent">
                    Magic Link (MTK Only)
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">
                    Single 256-bit #fragment key
                  </div>
                </button>
              </div>
            </fieldset>

            <div className="space-y-2.5 rounded-lg border border-warm-border bg-warm-canvas p-3.5">
              <Checkbox
                id="verify-pin-toggle"
                checked={pinEnabled}
                onChange={(e) => setPinEnabled(e.target.checked)}
                label={
                  <span className="font-mono text-fg uppercase">
                    Mix 600k PBKDF2 2FA PIN into HKDF
                  </span>
                }
              />
              {pinEnabled && (
                <Input
                  id="verify-pin-input"
                  type="text"
                  aria-label="Demo 2FA PIN"
                  monospace
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                type="button"
                variant="primary"
                size="md"
                loading={isEncrypting}
                loadingLabel="Deriving Keys & Encrypting..."
                onClick={() => void handleEncryptInspect()}
              >
                Encrypt in Browser RAM
              </Button>
              <span className="font-mono text-[11px] text-muted">
                Zero network requests · Uses Gateward native Web Crypto
              </span>
            </div>
          </div>
        </div>

        {cipherError && (
          <AlertBanner variant="danger" className="mt-4">
            {cipherError}
          </AlertBanner>
        )}
      </Card>

      {cipherRun && (
        <Card padding="md" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div>
              <Badge variant="accent" size="sm" dot>
                Live Cryptographic Frame
              </Badge>
              <h2 className="mt-2 text-base font-semibold text-fg">
                {cipherRun.sourceLabel} ({formatBytes(cipherRun.sourceByteLength)})
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  void runDecryptAttempt(cipherRun, cipherRun.activeWire)
                }
              >
                Decrypt &amp; Verify
              </Button>
              {!cipherRun.tampered ? (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => void handleTamperByte()}
                >
                  Tamper 1 Byte
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => void handleRestoreAuthentic()}
                >
                  Restore Ciphertext
                </Button>
              )}
            </div>
          </div>

          {decryptOutcome && (
            <AlertBanner
              variant={decryptOutcome.ok ? "success" : "danger"}
              title={decryptOutcome.message}
            >
              {decryptOutcome.recoveredPreview !== undefined && (
                <pre className="mt-2 overflow-x-auto rounded-lg border border-warm-border bg-warm-canvas p-2.5 font-mono text-[11px] text-fg">
                  {decryptOutcome.recoveredPreview}
                </pre>
              )}
            </AlertBanner>
          )}

          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-warm-border bg-warm-canvas p-3">
              <dt className="font-mono text-[10px] text-muted uppercase">
                Transfer UUID (HKDF Salt)
              </dt>
              <dd className="mt-1 font-mono text-xs break-all text-fg">
                {cipherRun.transferUuid}
              </dd>
            </div>
            <div className="rounded-lg border border-warm-border bg-warm-canvas p-3">
              <dt className="font-mono text-[10px] text-muted uppercase">
                {cipherRun.mode === "split_key_email"
                  ? "KeyA (#fragment share, 256-bit)"
                  : "MTK (#fragment key, 256-bit)"}
              </dt>
              <dd className="mt-1 font-mono text-xs break-all text-accent">
                {cipherRun.keyA}
              </dd>
            </div>
            {cipherRun.keyB && (
              <div className="rounded-lg border border-warm-border bg-warm-canvas p-3">
                <dt className="font-mono text-[10px] text-muted uppercase">
                  KeyB (Server OTP Share, 256-bit)
                </dt>
                <dd className="mt-1 font-mono text-xs break-all text-info-fg">
                  {cipherRun.keyB}
                </dd>
              </div>
            )}
            {cipherRun.pinSaltB64 && (
              <div className="rounded-lg border border-warm-border bg-warm-canvas p-3">
                <dt className="font-mono text-[10px] text-muted uppercase">
                  2FA PIN PBKDF2 Salt (16B)
                </dt>
                <dd className="mt-1 font-mono text-xs break-all text-warning-fg">
                  {cipherRun.pinSaltB64}
                </dd>
              </div>
            )}
            <div className="rounded-lg border border-warm-border bg-warm-canvas p-3">
              <dt className="font-mono text-[10px] text-muted uppercase">
                96-bit Random IV (12 bytes)
              </dt>
              <dd className="mt-1 font-mono text-xs break-all text-fg-secondary">
                {cipherRun.ivHex}
              </dd>
            </div>
            <div className="rounded-lg border border-warm-border bg-warm-canvas p-3">
              <dt className="font-mono text-[10px] text-muted uppercase">
                128-bit GCM Auth Tag (16 bytes)
              </dt>
              <dd className="mt-1 font-mono text-xs break-all text-fg-secondary">
                {cipherRun.tagHex}
              </dd>
            </div>
            <div className="rounded-lg border border-warm-border bg-warm-canvas p-3 sm:col-span-2">
              <dt className="font-mono text-[10px] text-muted uppercase">
                Chunk AAD (UUID || chunkIndex || isLastFlag)
              </dt>
              <dd className="mt-1 font-mono text-xs break-all text-fg-secondary">
                {cipherRun.aadHex}
              </dd>
            </div>
            <div className="rounded-lg border border-warm-border bg-warm-canvas p-3 sm:col-span-2">
              <dt className="font-mono text-[10px] text-muted uppercase">
                Encrypted Ciphertext Bytes{" "}
                {cipherRun.tampered ? "(1-BIT TAMPERED)" : "(Authentic)"}
              </dt>
              <dd
                className={`mt-1 font-mono text-xs break-all ${
                  cipherRun.tampered ? "text-danger-fg" : "text-fg-secondary"
                }`}
              >
                {cipherRun.ciphertextHex}
              </dd>
            </div>
          </dl>
        </Card>
      )}
    </div>
  );
}
