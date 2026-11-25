"use client";

import { useState } from "react";
import {
  type AuditChainEntry,
  type AuditChainVerificationResult,
  verifyAuditChain,
} from "@/lib/audit/chain";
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
import {
  type ReceiptVerificationResult,
  verifySignedReceipt,
} from "@/lib/receipts/verify";
import { formatBytes } from "@/lib/transfers/format";
import {
  buildSampleAuditChain,
  bytesToHex,
  flipByteAt,
  parseAuditExportJson,
  VERIFY_LAB_MAX_BYTES,
} from "@/lib/verify/inspector";

type LabTab = "cipher" | "audit" | "receipt";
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

export function VerifyLabClient() {
  const [activeTab, setActiveTab] = useState<LabTab>("cipher");

  // Tab 1: Live AES-256-GCM & Split-Key Inspector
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

  // Tab 2: Offline Audit Hash-Chain Verifier
  const [auditJsonInput, setAuditJsonInput] = useState("");
  const [auditEntries, setAuditEntries] = useState<AuditChainEntry[]>([]);
  const [auditResult, setAuditResult] =
    useState<AuditChainVerificationResult | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [isVerifyingAudit, setIsVerifyingAudit] = useState(false);

  // Tab 3: Offline Ed25519 Signed Receipt Verifier
  const [receiptJsonInput, setReceiptJsonInput] = useState("");
  const [receiptPubKeyInput, setReceiptPubKeyInput] = useState("");
  const [receiptResult, setReceiptResult] =
    useState<ReceiptVerificationResult | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  async function handleVerifyReceipt() {
    setReceiptError(null);
    setReceiptResult(null);
    try {
      const parsed = JSON.parse(receiptJsonInput) as unknown;
      const res = await verifySignedReceipt(
        parsed,
        receiptPubKeyInput.trim() || null,
      );
      setReceiptResult(res);
    } catch (err) {
      setReceiptError(
        err instanceof Error ? err.message : "Receipt JSON could not be parsed.",
      );
    }
  }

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
    // Flip a byte inside the encrypted ciphertext body (offset 12+) so GCM tag rejects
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

  async function verifyAuditText(rawText: string) {
    setIsVerifyingAudit(true);
    setAuditError(null);
    setAuditResult(null);

    try {
      const parsed = parseAuditExportJson(rawText);
      if (!parsed.ok) {
        setAuditEntries([]);
        setAuditError(parsed.error);
        return;
      }

      setAuditEntries(parsed.entries);
      const res = await verifyAuditChain(parsed.entries);
      setAuditResult(res);
    } catch (error) {
      setAuditError(
        error instanceof Error
          ? error.message
          : "Unable to verify audit JSON.",
      );
    } finally {
      setIsVerifyingAudit(false);
    }
  }

  async function handleLoadSampleChain(tampered: boolean) {
    const sample = await buildSampleAuditChain(tampered);
    setAuditJsonInput(sample);
    await verifyAuditText(sample);
  }

  async function handleAuditFileUpload(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setAuditJsonInput(text);
    await verifyAuditText(text);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 border-b border-border pb-4">
        <button
          type="button"
          onClick={() => setActiveTab("cipher")}
          className={`rounded-md border px-4 py-2 font-mono text-xs font-medium transition-colors ${
            activeTab === "cipher"
              ? "border-accent bg-accent/15 text-accent"
              : "border-border bg-surface text-zinc-300 hover:border-zinc-500"
          }`}
        >
          01 · Live AES-256-GCM &amp; Split-Key Inspector
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("audit")}
          className={`rounded-md border px-4 py-2 font-mono text-xs font-medium transition-colors ${
            activeTab === "audit"
              ? "border-accent bg-accent/15 text-accent"
              : "border-border bg-surface text-zinc-300 hover:border-zinc-500"
          }`}
        >
          02 · Offline Audit Hash-Chain Verifier
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("receipt")}
          className={`rounded-md border px-4 py-2 font-mono text-xs font-medium transition-colors ${
            activeTab === "receipt"
              ? "border-accent bg-accent/15 text-accent"
              : "border-border bg-surface text-zinc-300 hover:border-zinc-500"
          }`}
        >
          03 · Ed25519 Shredding Receipt Verifier
        </button>
      </div>

      {activeTab === "cipher" ? (
        <div className="space-y-6">
          <section className="rounded-lg border border-border bg-surface p-6">
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="verify-sample-text"
                    className="block font-mono text-xs text-muted uppercase"
                  >
                    Sample Secret Payload (Runs 100% in Local Browser RAM)
                  </label>
                  <textarea
                    id="verify-sample-text"
                    rows={4}
                    disabled={selectedFile !== null}
                    value={sampleText}
                    onChange={(e) => setSampleText(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-border bg-canvas p-3 font-mono text-xs text-zinc-100 focus:border-accent focus:outline-none disabled:opacity-40"
                  />
                </div>

                <div>
                  <label
                    htmlFor="verify-sample-file"
                    className="block font-mono text-xs text-muted uppercase"
                  >
                    Or Pick a Small Local File (&le; 1 MiB)
                  </label>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      id="verify-sample-file"
                      type="file"
                      onChange={handleFileSelect}
                      className="w-full text-xs text-zinc-300 file:mr-3 file:rounded file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:font-mono file:text-xs file:text-zinc-200"
                    />
                    {selectedFile && (
                      <button
                        type="button"
                        onClick={() => setSelectedFile(null)}
                        className="shrink-0 rounded border border-border px-2.5 py-1 font-mono text-xs text-muted hover:text-zinc-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <fieldset>
                  <legend className="font-mono text-xs text-muted uppercase">
                    Key Transport Mode
                  </legend>
                  <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setMode("split_key_email")}
                      className={`rounded-md border px-3 py-2.5 text-left text-xs transition-colors ${
                        mode === "split_key_email"
                          ? "border-accent bg-accent/10 text-emerald-200"
                          : "border-border bg-canvas text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      <div className="font-semibold">Split-Key (KeyA || KeyB)</div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        HKDF combines fragment + server OTP share
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("magic_link")}
                      className={`rounded-md border px-3 py-2.5 text-left text-xs transition-colors ${
                        mode === "magic_link"
                          ? "border-accent bg-accent/10 text-emerald-200"
                          : "border-border bg-canvas text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      <div className="font-semibold">Magic Link (MTK Only)</div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        Single 256-bit #fragment key
                      </div>
                    </button>
                  </div>
                </fieldset>

                <div className="rounded-md border border-border bg-canvas p-3.5">
                  <label className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono text-zinc-200 uppercase">
                      Mix 600k PBKDF2 2FA PIN into HKDF
                    </span>
                    <input
                      type="checkbox"
                      checked={pinEnabled}
                      onChange={(e) => setPinEnabled(e.target.checked)}
                      className="h-4 w-4 accent-accent"
                    />
                  </label>
                  {pinEnabled && (
                    <input
                      type="text"
                      aria-label="Demo 2FA PIN"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      className="mt-2.5 w-full rounded border border-border bg-surface px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-accent focus:outline-none"
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={isEncrypting}
                    onClick={handleEncryptInspect}
                    className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
                  >
                    {isEncrypting
                      ? "Deriving Keys & Encrypting..."
                      : "Encrypt in Browser RAM"}
                  </button>
                  <span className="font-mono text-[11px] text-muted">
                    Zero network requests · Uses Gateward native Web Crypto
                  </span>
                </div>
              </div>
            </div>

            {cipherError && (
              <p
                role="alert"
                className="mt-4 rounded border border-danger/40 bg-danger/10 p-3 text-xs text-rose-200"
              >
                {cipherError}
              </p>
            )}
          </section>

          {cipherRun && (
            <section className="space-y-5 rounded-lg border border-border bg-surface p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div>
                  <p className="font-mono text-xs tracking-widest text-accent uppercase">
                    Live Cryptographic Frame
                  </p>
                  <h2 className="mt-0.5 text-base font-semibold text-zinc-100">
                    {cipherRun.sourceLabel} ({formatBytes(cipherRun.sourceByteLength)})
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => runDecryptAttempt(cipherRun, cipherRun.activeWire)}
                    className="rounded border border-border bg-elevated px-3 py-1.5 font-mono text-xs text-zinc-200 hover:border-accent/60 hover:text-accent"
                  >
                    Decrypt &amp; Verify
                  </button>
                  {!cipherRun.tampered ? (
                    <button
                      type="button"
                      onClick={handleTamperByte}
                      className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 font-mono text-xs font-medium text-danger hover:bg-danger/20"
                    >
                      Tamper 1 Byte
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRestoreAuthentic}
                      className="rounded border border-accent/40 bg-accent/10 px-3 py-1.5 font-mono text-xs font-medium text-accent hover:bg-accent/20"
                    >
                      Restore Ciphertext
                    </button>
                  )}
                </div>
              </div>

              {decryptOutcome && (
                <div
                  role="status"
                  className={`rounded-md border p-4 text-xs ${
                    decryptOutcome.ok
                      ? "border-accent/40 bg-accent/10 text-emerald-200"
                      : "border-danger/50 bg-danger/10 text-rose-200"
                  }`}
                >
                  <p className="font-semibold">{decryptOutcome.message}</p>
                  {decryptOutcome.recoveredPreview !== undefined && (
                    <pre className="mt-2 overflow-x-auto rounded border border-border bg-canvas p-2.5 font-mono text-[11px] text-zinc-200">
                      {decryptOutcome.recoveredPreview}
                    </pre>
                  )}
                </div>
              )}

              <dl className="grid gap-3 sm:grid-cols-2">
                <div className="rounded border border-border bg-canvas p-3">
                  <dt className="font-mono text-[10px] text-muted uppercase">
                    Transfer UUID (HKDF Salt)
                  </dt>
                  <dd className="mt-1 font-mono text-xs break-all text-zinc-100">
                    {cipherRun.transferUuid}
                  </dd>
                </div>
                <div className="rounded border border-border bg-canvas p-3">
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
                  <div className="rounded border border-border bg-canvas p-3">
                    <dt className="font-mono text-[10px] text-muted uppercase">
                      KeyB (Server OTP Share, 256-bit)
                    </dt>
                    <dd className="mt-1 font-mono text-xs break-all text-sky-300">
                      {cipherRun.keyB}
                    </dd>
                  </div>
                )}
                {cipherRun.pinSaltB64 && (
                  <div className="rounded border border-border bg-canvas p-3">
                    <dt className="font-mono text-[10px] text-muted uppercase">
                      2FA PIN PBKDF2 Salt (16B)
                    </dt>
                    <dd className="mt-1 font-mono text-xs break-all text-amber-300">
                      {cipherRun.pinSaltB64}
                    </dd>
                  </div>
                )}
                <div className="rounded border border-border bg-canvas p-3">
                  <dt className="font-mono text-[10px] text-muted uppercase">
                    96-bit Random IV (12 bytes)
                  </dt>
                  <dd className="mt-1 font-mono text-xs break-all text-zinc-200">
                    {cipherRun.ivHex}
                  </dd>
                </div>
                <div className="rounded border border-border bg-canvas p-3">
                  <dt className="font-mono text-[10px] text-muted uppercase">
                    128-bit GCM Auth Tag (16 bytes)
                  </dt>
                  <dd className="mt-1 font-mono text-xs break-all text-zinc-200">
                    {cipherRun.tagHex}
                  </dd>
                </div>
                <div className="rounded border border-border bg-canvas p-3 sm:col-span-2">
                  <dt className="font-mono text-[10px] text-muted uppercase">
                    Chunk AAD (UUID || chunkIndex || isLastFlag)
                  </dt>
                  <dd className="mt-1 font-mono text-xs break-all text-zinc-300">
                    {cipherRun.aadHex}
                  </dd>
                </div>
                <div className="rounded border border-border bg-canvas p-3 sm:col-span-2">
                  <dt className="font-mono text-[10px] text-muted uppercase">
                    Encrypted Ciphertext Bytes{" "}
                    {cipherRun.tampered ? "(1-BIT TAMPERED)" : "(Authentic)"}
                  </dt>
                  <dd
                    className={`mt-1 font-mono text-xs break-all ${
                      cipherRun.tampered ? "text-danger" : "text-zinc-200"
                    }`}
                  >
                    {cipherRun.ciphertextHex}
                  </dd>
                </div>
              </dl>
            </section>
          )}
        </div>
      ) : activeTab === "audit" ? (
        <div className="space-y-6">
          <section className="space-y-4 rounded-lg border border-border bg-surface p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-zinc-100">
                  Paste or Upload Exported Audit JSON
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Accepts JSON files from <span className="font-mono">/app/audit</span>{" "}
                  and verifies every SHA-256 hash link strictly inside your
                  browser.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleLoadSampleChain(false)}
                  className="rounded border border-accent/40 bg-accent/10 px-3 py-1.5 font-mono text-xs text-accent hover:bg-accent/20"
                >
                  Load Valid Sample Chain
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadSampleChain(true)}
                  className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 font-mono text-xs text-danger hover:bg-danger/20"
                >
                  Load Tampered Sample (seq #3)
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label
                htmlFor="audit-json-file"
                className="font-mono text-xs text-muted uppercase"
              >
                Import .json File:
              </label>
              <input
                id="audit-json-file"
                type="file"
                accept=".json,application/json"
                onChange={handleAuditFileUpload}
                className="text-xs text-zinc-300 file:mr-3 file:rounded file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:font-mono file:text-xs file:text-zinc-200"
              />
            </div>

            <textarea
              aria-label="Exported Gateward Audit JSON"
              rows={8}
              value={auditJsonInput}
              onChange={(e) => setAuditJsonInput(e.target.value)}
              placeholder='Paste exported `{ "events": [...] }` JSON here...'
              className="w-full rounded-md border border-border bg-canvas p-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />

            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-muted">
                Verification algorithm: SHA-256(gateward-audit-v1|seq|id|...)
              </span>
              <button
                type="button"
                disabled={isVerifyingAudit || auditJsonInput.trim().length === 0}
                onClick={() => verifyAuditText(auditJsonInput)}
                className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {isVerifyingAudit
                  ? "Verifying Hashes..."
                  : "Verify SHA-256 Chain Locally"}
              </button>
            </div>

            {auditError && (
              <p
                role="alert"
                className="rounded border border-danger/40 bg-danger/10 p-3 text-xs text-rose-200"
              >
                {auditError}
              </p>
            )}
          </section>

          {auditResult && (
            <section className="space-y-4 rounded-lg border border-border bg-surface p-6">
              <div
                role="status"
                className={`rounded-md border p-4 text-xs ${
                  auditResult.valid
                    ? "border-accent/40 bg-accent/10 text-emerald-200"
                    : "border-danger/50 bg-danger/10 text-rose-200"
                }`}
              >
                <p className="font-semibold">
                  {auditResult.valid
                    ? `SHA-256 Chain Verified (${auditResult.totalChecked} events intact)`
                    : `Tampering Detected at seq #${auditResult.brokenAtSeq}`}
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  {auditResult.valid
                    ? `Head digest: ${auditResult.headHash ?? "n/a"}`
                    : auditResult.reason}
                </p>
              </div>

              {auditEntries.length > 0 && (
                <div className="divide-y divide-border rounded-md border border-border bg-canvas">
                  {auditEntries.map((ev) => {
                    const isBroken = auditResult.brokenAtSeq === ev.seq;
                    return (
                      <div
                        key={`${ev.seq}-${ev.id}`}
                        className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 font-mono text-xs ${
                          isBroken ? "bg-danger/15 text-rose-200" : "text-zinc-200"
                        }`}
                      >
                        <span>
                          #{ev.seq} · {ev.eventType} · {ev.createdAt}
                        </span>
                        <span className="truncate text-[11px] text-muted">
                          {ev.eventHash.slice(0, 16)}…
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <section className="space-y-4 rounded-lg border border-border bg-surface p-6">
            <div>
              <h2 className="text-lg font-semibold text-zinc-100">
                Offline Ed25519 Shredding Receipt Verifier
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Paste a downloaded <code>gateward-receipt-*.json</code> certificate
                to verify Gateward&apos;s Ed25519 signature strictly inside your
                browser using native Web Crypto.
              </p>
            </div>

            <label className="block space-y-1 text-xs text-zinc-300">
              <span>Optional Override Public Key Raw Base64URL (from /api/well-known/receipt-keys)</span>
              <input
                type="text"
                value={receiptPubKeyInput}
                onChange={(e) => setReceiptPubKeyInput(e.target.value)}
                placeholder="Leave blank to verify against embedded envelope public_key"
                className="w-full rounded-md border border-border bg-canvas px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
            </label>

            <textarea
              aria-label="Signed Gateward Receipt JSON"
              rows={8}
              value={receiptJsonInput}
              onChange={(e) => setReceiptJsonInput(e.target.value)}
              placeholder='Paste signed { "receipt": ..., "algorithm": "Ed25519", "signature": ... } JSON here...'
              className="w-full rounded-md border border-border bg-canvas p-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />

            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-muted">
                Algorithm: Ed25519 over gateward-receipt-v1\n&lt;canonical-json&gt;
              </span>
              <button
                type="button"
                disabled={receiptJsonInput.trim().length === 0}
                onClick={() => void handleVerifyReceipt()}
                className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                Verify Ed25519 Receipt Locally
              </button>
            </div>

            {receiptError && (
              <p
                role="alert"
                className="rounded border border-danger/40 bg-danger/10 p-3 text-xs text-rose-200"
              >
                {receiptError}
              </p>
            )}

            {receiptResult && (
              <div
                role="status"
                className={`rounded-md border p-4 text-xs ${
                  receiptResult.valid
                    ? "border-accent/40 bg-accent/10 text-emerald-200"
                    : "border-danger/50 bg-danger/10 text-rose-200"
                }`}
              >
                <p className="font-semibold">
                  {receiptResult.valid
                    ? `Ed25519 Signature Valid (${receiptResult.keyId ?? "unknown key"})`
                    : "Ed25519 Receipt Verification Failed"}
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  {receiptResult.valid
                    ? receiptResult.roomId
                      ? `Verified room_id: ${receiptResult.roomId}`
                      : `Verified transfer_id: ${receiptResult.transferId ?? "n/a"}`
                    : receiptResult.reason}
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
