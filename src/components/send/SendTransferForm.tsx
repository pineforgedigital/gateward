"use client";

import { useRef, useState } from "react";
import {
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  encodeMasterTransferKey,
  encryptChunks,
  encryptMetadata,
  generateMasterTransferKey,
  generatePinSalt,
  type TransferMetadata,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";

type PayloadMode = "secret" | "file";
type ExpirationPresetId = "24h" | "burn" | "1h" | "3d" | "7d";

interface ExpirationPreset {
  id: ExpirationPresetId;
  label: string;
  description: string;
  ttlSeconds: number;
  burnAfterView: boolean;
}

const EXPIRATION_PRESETS: readonly ExpirationPreset[] = [
  {
    id: "24h",
    label: "24 hours",
    description: "Default ephemeral window",
    ttlSeconds: 86400,
    burnAfterView: false,
  },
  {
    id: "burn",
    label: "Burn After Viewing",
    description: "1 reveal · expires at 7d if unopened",
    ttlSeconds: 604800,
    burnAfterView: true,
  },
  {
    id: "1h",
    label: "1 hour",
    description: "Short-lived handoff",
    ttlSeconds: 3600,
    burnAfterView: false,
  },
  {
    id: "3d",
    label: "3 days",
    description: "Extended client window",
    ttlSeconds: 259200,
    burnAfterView: false,
  },
  {
    id: "7d",
    label: "7 days",
    description: "Maximum allowed TTL",
    ttlSeconds: 604800,
    burnAfterView: false,
  },
];

interface InitResponse {
  transfer_uuid: string;
  expires_at: string;
  upload_urls: string[];
}

interface UploadProgress {
  completedChunks: number;
  totalChunks: number;
  statusMessage: string;
}

interface CompletedTransfer {
  shareUrl: string;
  transferUuid: string;
  expiresAt: string;
  burnAfterView: boolean;
  pinProtected: boolean;
}

export function SendTransferForm() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<PayloadMode>("secret");
  const [secretText, setSecretText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [presetId, setPresetId] = useState<ExpirationPresetId>("24h");
  const [pinEnabled, setPinEnabled] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [showPin, setShowPin] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [completed, setCompleted] = useState<CompletedTransfer | null>(null);
  const [copied, setCopied] = useState(false);

  const selectedPreset =
    EXPIRATION_PRESETS.find((preset) => preset.id === presetId) ??
    EXPIRATION_PRESETS[0]!;

  const secretBytesLength =
    mode === "secret" ? new TextEncoder().encode(secretText).byteLength : 0;
  const activePayloadBytes =
    mode === "secret" ? secretBytesLength : (selectedFile?.size ?? 0);
  const plannedChunks =
    mode === "file" && selectedFile
      ? calculateChunkCount(selectedFile.size)
      : mode === "secret" && secretBytesLength > 0
        ? calculateChunkCount(secretBytesLength)
        : 0;

  const canSubmit =
    !isSubmitting &&
    (!pinEnabled || pinInput.length >= 6) &&
    ((mode === "secret" && secretText.length > 0) ||
      (mode === "file" && selectedFile !== null));

  function handleSelectFile(file: File | null) {
    setSelectedFile(file);
    setErrorMessage(null);
  }

  function handleReset() {
    setSecretText("");
    setSelectedFile(null);
    setPinEnabled(false);
    setPinInput("");
    setShowPin(false);
    setProgress(null);
    setErrorMessage(null);
    setCompleted(null);
    setCopied(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleCopyLink() {
    if (!completed) return;
    try {
      await navigator.clipboard.writeText(completed.shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMessage(
        "Clipboard access was blocked. Copy the magic link manually from the box above.",
      );
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setProgress({
      completedChunks: 0,
      totalChunks: Math.max(1, plannedChunks),
      statusMessage: pinEnabled
        ? "Deriving 2FA PIN key locally..."
        : "Initializing encrypted transfer slot...",
    });

    let pinKey: Uint8Array | null = null;
    try {
      const secretBytes =
        mode === "secret" ? new TextEncoder().encode(secretText) : null;
      const payloadInput = mode === "secret" ? secretBytes! : selectedFile!;
      const totalSizeBytes =
        mode === "secret" ? secretBytes!.byteLength : selectedFile!.size;
      const chunkCount = calculateChunkCount(totalSizeBytes);

      let pinSaltB64: string | undefined;
      let pinAuthVerifierB64: string | undefined;
      if (pinEnabled) {
        if (pinInput.length < 6) {
          throw new Error("2FA PIN must be at least 6 characters.");
        }
        const pinSalt = generatePinSalt();
        const splitPin = await deriveSplitPinKeys(pinInput, pinSalt);
        pinKey = splitPin.pinKey;
        pinSaltB64 = encodeBase64Url(pinSalt);
        pinAuthVerifierB64 = encodeBase64Url(splitPin.pinAuthVerifier);
      }

      setProgress({
        completedChunks: 0,
        totalChunks: Math.max(1, plannedChunks),
        statusMessage: "Initializing encrypted transfer slot...",
      });

      const initRes = await fetch("/api/transfers/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: chunkCount,
          total_size_bytes: totalSizeBytes,
          ttl_seconds: selectedPreset.ttlSeconds,
          burn_after_view: selectedPreset.burnAfterView,
          ...(pinSaltB64 && pinAuthVerifierB64
            ? {
                pin_salt: pinSaltB64,
                pin_auth_verifier: pinAuthVerifierB64,
              }
            : {}),
        }),
      });

      if (!initRes.ok) {
        const errPayload = (await initRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errPayload?.error ?? "Failed to initialize transfer on server.",
        );
      }

      const initData = (await initRes.json()) as InitResponse;
      if (initData.upload_urls.length !== chunkCount) {
        throw new Error("Server returned an unexpected number of upload URLs.");
      }

      const mtk = generateMasterTransferKey();
      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        initData.transfer_uuid,
        pinKey ?? undefined,
      );

      const metadata: TransferMetadata =
        mode === "secret"
          ? {
              version: 1,
              kind: "secret",
              mimeType: "text/plain; charset=utf-8",
              originalSizeBytes: totalSizeBytes,
              chunkCount,
              chunkSizeBytes: CHUNK_SIZE_BYTES,
            }
          : {
              version: 1,
              kind: "file",
              filename: selectedFile!.name,
              mimeType: selectedFile!.type || "application/octet-stream",
              originalSizeBytes: totalSizeBytes,
              chunkCount,
              chunkSizeBytes: CHUNK_SIZE_BYTES,
            };

      const encryptedMetadata = await encryptMetadata(
        metadata,
        metadataKey,
        initData.transfer_uuid,
      );

      for await (const chunk of encryptChunks(payloadInput, {
        payloadKey,
        transferUuid: initData.transfer_uuid,
      })) {
        const uploadUrl = initData.upload_urls[chunk.chunkIndex];
        if (!uploadUrl) {
          throw new Error(
            `Missing presigned upload URL for chunk ${chunk.chunkIndex}.`,
          );
        }

        setProgress({
          completedChunks: chunk.chunkIndex,
          totalChunks: chunk.totalChunks,
          statusMessage: `Encrypting & uploading locally — chunk ${chunk.chunkIndex + 1} of ${chunk.totalChunks}...`,
        });

        const putRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Type": "application/octet-stream",
          },
          body: chunk.ciphertext,
        });

        if (!putRes.ok) {
          throw new Error(
            `Encrypted chunk ${chunk.chunkIndex + 1} upload failed (HTTP ${putRes.status}).`,
          );
        }

        setProgress({
          completedChunks: chunk.chunkIndex + 1,
          totalChunks: chunk.totalChunks,
          statusMessage: `Encrypted & uploaded chunk ${chunk.chunkIndex + 1} of ${chunk.totalChunks}`,
        });
      }

      const completeRes = await fetch(
        `/api/transfers/${initData.transfer_uuid}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            encrypted_metadata: encodeBase64Url(encryptedMetadata),
          }),
        },
      );

      if (!completeRes.ok) {
        const errPayload = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errPayload?.error ?? "Failed to finalize encrypted transfer.",
        );
      }

      const encodedMtk = encodeMasterTransferKey(mtk);
      mtk.fill(0);
      if (secretBytes) {
        secretBytes.fill(0);
      }

      const shareUrl = `${window.location.origin}/d/${initData.transfer_uuid}#${encodedMtk}`;
      setCompleted({
        shareUrl,
        transferUuid: initData.transfer_uuid,
        expiresAt: initData.expires_at,
        burnAfterView: selectedPreset.burnAfterView,
        pinProtected: pinEnabled,
      });
      setSecretText("");
      setSelectedFile(null);
      setPinInput("");
      setPinEnabled(false);
      setShowPin(false);
      setProgress(null);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unexpected encryption or upload error.";
      setErrorMessage(message);
      setProgress(null);
    } finally {
      if (pinKey) {
        pinKey.fill(0);
      }
      setIsSubmitting(false);
    }
  }

  if (completed) {
    return (
      <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Encrypted & Ready
            </p>
            <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
              Share your zero-knowledge link
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {completed.pinProtected && (
              <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning">
                2FA PIN PROTECTED
              </span>
            )}
            {completed.burnAfterView ? (
              <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning">
                BURN AFTER VIEWING
              </span>
            ) : (
              <span className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
                ACTIVE
              </span>
            )}
          </div>
        </div>

        <div className="mt-6">
          <label
            htmlFor="magic-link-output"
            className="block font-mono text-xs text-muted uppercase"
          >
            Magic Link (key stays in #fragment)
          </label>
          <div className="mt-2 flex flex-col gap-3 sm:flex-row">
            <input
              id="magic-link-output"
              type="text"
              readOnly
              value={completed.shareUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 font-mono text-xs text-zinc-100 focus:border-accent focus:outline-none sm:text-sm"
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="shrink-0 rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {copied ? "Copied" : "Copy Link"}
            </button>
          </div>
        </div>

        <div className="mt-5 rounded-md border border-warning/30 bg-warning/10 p-4 text-sm text-amber-200">
          Gateward does not store this link&apos;s decryption key. If you close
          this window before copying it, you will need to create a new transfer.
        </div>

        {completed.pinProtected && (
          <div className="mt-3 rounded-md border border-accent/30 bg-accent/10 p-4 text-sm text-emerald-200">
            Share the 2FA PIN with your recipient via a{" "}
            <strong className="font-semibold">separate channel</strong> (e.g.,
            SMS or phone call). This transfer permanently auto-burns after 5
            failed PIN attempts.
          </div>
        )}

        <dl className="mt-6 grid gap-3 border-t border-border pt-5 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-mono text-muted uppercase">Transfer ID</dt>
            <dd className="mt-1 font-mono text-zinc-200">
              {completed.transferUuid}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-muted uppercase">Auto-Expires At</dt>
            <dd className="mt-1 font-mono text-zinc-200">
              {new Date(completed.expiresAt).toLocaleString()}
            </dd>
          </div>
        </dl>

        {errorMessage && (
          <p className="mt-4 text-sm text-danger" role="alert">
            {errorMessage}
          </p>
        )}

        <div className="mt-6 border-t border-border pt-5">
          <button
            type="button"
            onClick={handleReset}
            className="rounded-md border border-border bg-elevated px-4 py-2 text-sm font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-zinc-50"
          >
            Create Another Transfer
          </button>
        </div>
      </div>
    );
  }

  const progressPercent =
    progress && progress.totalChunks > 0
      ? Math.round((progress.completedChunks / progress.totalChunks) * 100)
      : 0;

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-lg border border-border bg-surface p-6 sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Client-Side AES-256-GCM
          </p>
          <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
            Create Encrypted Transfer
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Payload type"
          className="inline-flex rounded-md border border-border bg-canvas p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "secret"}
            disabled={isSubmitting}
            onClick={() => {
              setMode("secret");
              setErrorMessage(null);
            }}
            className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
              mode === "secret"
                ? "bg-elevated text-zinc-50"
                : "text-muted hover:text-zinc-200"
            }`}
          >
            Text Secret
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "file"}
            disabled={isSubmitting}
            onClick={() => {
              setMode("file");
              setErrorMessage(null);
            }}
            className={`rounded px-3.5 py-1.5 text-xs font-medium transition-colors ${
              mode === "file"
                ? "bg-elevated text-zinc-50"
                : "text-muted hover:text-zinc-200"
            }`}
          >
            File Upload
          </button>
        </div>
      </div>

      <div className="mt-6">
        {mode === "secret" ? (
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="secret-textarea"
                className="font-mono text-xs text-muted uppercase"
              >
                Secret / Password / API Key
              </label>
              <span className="font-mono text-xs text-muted">
                {formatBytes(secretBytesLength)}
              </span>
            </div>
            <textarea
              id="secret-textarea"
              rows={7}
              disabled={isSubmitting}
              value={secretText}
              onChange={(e) => {
                setSecretText(e.target.value);
                setErrorMessage(null);
              }}
              placeholder="Paste credentials, .env entries, or sensitive notes..."
              className="mt-2 w-full rounded-md border border-border bg-canvas p-3.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none disabled:opacity-60"
            />
          </div>
        ) : (
          <div>
            <span className="block font-mono text-xs text-muted uppercase">
              Encrypted File (5 MiB chunk streaming)
            </span>
            <input
              ref={fileInputRef}
              type="file"
              disabled={isSubmitting}
              onChange={(e) =>
                handleSelectFile(e.target.files?.[0] ?? null)
              }
              className="sr-only"
              id="transfer-file-input"
            />
            <div
              role="button"
              tabIndex={0}
              onClick={() => !isSubmitting && fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !isSubmitting) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isSubmitting) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (isSubmitting) return;
                handleSelectFile(e.dataTransfer.files?.[0] ?? null);
              }}
              className={`mt-2 flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-6 py-10 text-center transition-colors ${
                isDragging
                  ? "border-accent bg-accent/10"
                  : "border-border bg-canvas hover:border-zinc-500"
              }`}
            >
              {selectedFile ? (
                <div className="space-y-1">
                  <p className="font-mono text-sm font-medium text-zinc-100">
                    {selectedFile.name}
                  </p>
                  <p className="font-mono text-xs text-muted">
                    {formatBytes(selectedFile.size)} · {plannedChunks}{" "}
                    {plannedChunks === 1 ? "chunk" : "chunks"}
                  </p>
                  <p className="pt-2 text-xs text-accent">
                    Click or drop another file to replace
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-zinc-200">
                    Drag and drop a file here, or click to browse
                  </p>
                  <p className="font-mono text-xs text-muted">
                    Encrypted chunk-by-chunk locally before upload
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <fieldset className="mt-6" disabled={isSubmitting}>
        <legend className="font-mono text-xs text-muted uppercase">
          Self-Destruct Timer
        </legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-5">
          {EXPIRATION_PRESETS.map((preset) => {
            const active = preset.id === presetId;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setPresetId(preset.id)}
                className={`rounded-md border px-3 py-2.5 text-left transition-colors ${
                  active
                    ? preset.burnAfterView
                      ? "border-warning bg-warning/10 text-amber-200"
                      : "border-accent bg-accent/10 text-emerald-200"
                    : "border-border bg-canvas text-zinc-300 hover:border-zinc-600"
                }`}
              >
                <div className="text-xs font-semibold">{preset.label}</div>
                <div className="mt-0.5 text-[11px] leading-tight text-muted">
                  {preset.description}
                </div>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-6 rounded-md border border-border bg-canvas p-4">
        <label className="flex items-center justify-between gap-4">
          <div>
            <span className="font-mono text-xs font-medium text-zinc-200 uppercase">
              Require 2FA PIN / Passcode (Optional)
            </span>
            <p className="mt-0.5 text-xs text-muted">
              Binds payload encryption to an out-of-band PIN and auto-burns
              after 5 failed attempts.
            </p>
          </div>
          <input
            type="checkbox"
            disabled={isSubmitting}
            checked={pinEnabled}
            onChange={(e) => {
              setPinEnabled(e.target.checked);
              if (!e.target.checked) {
                setPinInput("");
              }
            }}
            className="h-4 w-4 rounded border-border bg-surface accent-accent"
          />
        </label>

        {pinEnabled && (
          <div className="mt-4 border-t border-border pt-4">
            <label
              htmlFor="transfer-pin-input"
              className="block font-mono text-xs text-muted uppercase"
            >
              2FA PIN (minimum 6 characters)
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="transfer-pin-input"
                type={showPin ? "text" : "password"}
                autoComplete="off"
                minLength={6}
                disabled={isSubmitting}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Enter 6+ digit PIN or passcode"
                className="w-full rounded-md border border-border bg-surface px-3.5 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                className="shrink-0 rounded-md border border-border bg-elevated px-3 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-500"
              >
                {showPin ? "Hide" : "Show"}
              </button>
            </div>
          </div>
        )}
      </div>

      {progress && (
        <div
          className="mt-6 rounded-md border border-border bg-canvas p-4"
          aria-live="polite"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-200">
              {progress.statusMessage}
            </span>
            <span className="font-mono text-accent">{progressPercent}%</span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-elevated">
            <div
              className="h-full bg-accent transition-all duration-200"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-5 rounded-md border border-danger/40 bg-danger/10 p-3.5 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
        <span className="font-mono text-xs text-muted">
          {plannedChunks > 0
            ? `${formatBytes(activePayloadBytes)} · ${plannedChunks} ${plannedChunks === 1 ? "chunk" : "chunks"}`
            : "Ready for local encryption"}
        </span>
        <button
          type="submit"
          disabled={!canSubmit}
          className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isSubmitting ? "Encrypting & Uploading..." : "Encrypt & Create Link"}
        </button>
      </div>
    </form>
  );
}
