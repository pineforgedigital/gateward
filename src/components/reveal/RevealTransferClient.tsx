"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardCountdownPill } from "@/components/shared/ClipboardCountdownPill";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import { useClipboardAutoClear } from "@/components/shared/useClipboardAutoClear";
import {
  type BundleFileEntry,
  collectDecryptedBytes,
  decodeBase64Url,
  decodeMasterTransferKey,
  decryptChunks,
  decryptMetadata,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  extractFileSlices,
  normalizeTransferFiles,
  type TransferMetadata,
  zeroByteBuffers,
} from "@/lib/crypto";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";
import {
  probeOpfsAvailability,
  removeOpfsTempFileMainThread,
  resolveDownloadStrategy,
  streamDecryptToOpfs,
  sweepStaleOpfsTempFiles,
  wipeOpfsTempFileInWorker,
} from "@/lib/transfers/opfs-stream";

type RevealViewState =
  | { kind: "initializing" }
  | { kind: "missing_key" }
  | { kind: "unavailable" }
  | { kind: "ready" }
  | { kind: "decrypting"; completedChunks: number; totalChunks: number; label: string }
  | {
    kind: "revealed_secret";
    secretText: string;
    metadata: TransferMetadata;
    burnAfterView: boolean;
  }
  | {
    kind: "revealed_files";
    storage: "ram" | "opfs";
    files: BundleFileEntry[];
    chunks: Uint8Array<ArrayBuffer>[] | null;
    opfsFile: File | null;
    tempFilename: string | null;
    opfsWarning: string | null;
    metadata: TransferMetadata;
    burnAfterView: boolean;
  }
  | { kind: "error"; message: string };

interface RevealApiResponse {
  transfer_uuid: string;
  delivery_mode?: "magic_link" | "split_key_email";
  encrypted_metadata: string;
  server_key_share?: string;
  chunk_count: number;
  total_size_bytes: number;
  burn_after_view: boolean;
  expires_at: string;
  download_urls: string[];
}

interface RevealTransferClientProps {
  transferId: string;
  initialAvailable: boolean;
  initialBurnAfterView: boolean;
  initialDeliveryMode: "magic_link" | "split_key_email";
  initialPinRequired: boolean;
  initialPinSalt: string | null;
}

export function RevealTransferClient({
  transferId,
  initialAvailable,
  initialBurnAfterView,
  initialDeliveryMode,
  initialPinRequired,
  initialPinSalt,
}: RevealTransferClientProps) {
  const hasInitializedRef = useRef(false);
  const mtkRef = useRef<Uint8Array | null>(null);
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const opfsAvailableRef = useRef(false);
  const opfsTempFilenameRef = useRef<string | null>(null);

  const [state, setState] = useState<RevealViewState>({ kind: "initializing" });
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );
  const clipboard = useClipboardAutoClear(30);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState("");
  const [otpError, setOtpError] = useState<{
    code: "OTP_REQUIRED" | "INVALID_OTP";
    attemptsRemaining: number;
  } | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<{ attemptsRemaining: number } | null>(
    null,
  );
  const [showSecret, setShowSecret] = useState(false);

  useEffect(() => {
    if (hasInitializedRef.current) {
      return;
    }
    hasInitializedRef.current = true;

    const rawHash = window.location.hash;
    const encodedKey = rawHash.startsWith("#") ? rawHash.slice(1).trim() : "";

    // Immediately strip #fragment from address bar to prevent Referer/history leakage.
    if (rawHash) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
    }

    let nextState: RevealViewState;
    if (!encodedKey) {
      nextState = { kind: "missing_key" };
    } else {
      try {
        mtkRef.current = decodeMasterTransferKey(encodedKey);
        nextState = initialAvailable
          ? { kind: "ready" }
          : { kind: "unavailable" };
      } catch {
        nextState = { kind: "missing_key" };
      }
    }

    void sweepStaleOpfsTempFiles()
      .then(() => probeOpfsAvailability())
      .then((available) => {
        opfsAvailableRef.current = available;
      })
      .catch(() => {
        opfsAvailableRef.current = false;
      });

    queueMicrotask(() => {
      setState(nextState);
    });
  }, [initialAvailable]);

  useEffect(() => {
    const activeDownloadUrls = activeDownloadUrlsRef.current;
    const clearRamAndUrls = () => {
      for (const url of activeDownloadUrls) {
        URL.revokeObjectURL(url);
      }
      activeDownloadUrls.clear();
      if (decryptedChunksRef.current.length > 0) {
        zeroByteBuffers(decryptedChunksRef.current);
        decryptedChunksRef.current = [];
      }
      if (mtkRef.current) {
        mtkRef.current.fill(0);
        mtkRef.current = null;
      }
    };

    const handlePageHide = () => {
      clearRamAndUrls();
      if (opfsTempFilenameRef.current) {
        removeOpfsTempFileMainThread(opfsTempFilenameRef.current);
        opfsTempFilenameRef.current = null;
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      clearRamAndUrls();
      if (opfsTempFilenameRef.current) {
        const leftover = opfsTempFilenameRef.current;
        opfsTempFilenameRef.current = null;
        void wipeOpfsTempFileInWorker(leftover);
      }
    };
  }, []);

  async function handleRequestOtp() {
    if (!recipientEmail.trim() || isSendingOtp) return;
    setIsSendingOtp(true);
    setOtpNotice(null);
    setOtpError(null);
    try {
      const res = await fetch(`/api/transfers/${transferId}/otp/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: recipientEmail.trim() }),
      });
      const data = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(
          data?.error ?? "Unable to request verification code right now.",
        );
      }

      setOtpRequested(true);
      setOtpNotice(
        data?.message ??
        "If this email matches the intended recipient, a 6-digit verification code has been sent.",
      );
    } catch (error) {
      setOtpNotice(
        error instanceof Error
          ? error.message
          : "Unable to send verification code.",
      );
    } finally {
      setIsSendingOtp(false);
    }
  }

  async function handleRevealClick() {
    const mtk = mtkRef.current;
    if (!mtk) {
      setState({ kind: "missing_key" });
      return;
    }

    const isSplitKey = initialDeliveryMode === "split_key_email";
    if (isSplitKey && !/^\d{6}$/.test(otpInput.trim())) {
      return;
    }
    if (initialPinRequired && pinInput.length === 0) {
      return;
    }

    setPinError(null);
    setOtpError(null);
    setState({
      kind: "decrypting",
      completedChunks: 0,
      totalChunks: 1,
      label: initialPinRequired
        ? "Deriving 2FA PIN verifier locally..."
        : isSplitKey
          ? "Verifying 6-digit code and releasing server key share..."
          : "Requesting encrypted payload...",
    });

    let pinKey: Uint8Array | null = null;
    let serverKeyShare: Uint8Array | null = null;
    try {
      let pinAuthVerifierB64: string | undefined;
      if (initialPinRequired) {
        if (!initialPinSalt) {
          throw new Error("Transfer PIN metadata is incomplete.");
        }
        const splitPin = await deriveSplitPinKeys(
          pinInput,
          decodeBase64Url(initialPinSalt),
        );
        pinKey = splitPin.pinKey;
        pinAuthVerifierB64 = encodeBase64Url(splitPin.pinAuthVerifier);
        setState({
          kind: "decrypting",
          completedChunks: 0,
          totalChunks: 1,
          label: "Verifying 2FA PIN...",
        });
      }

      const bodyPayload: Record<string, string> = {};
      if (isSplitKey) {
        bodyPayload.otp_code = otpInput.trim();
      }
      if (pinAuthVerifierB64) {
        bodyPayload.pin_auth_verifier = pinAuthVerifierB64;
      }

      const revealRes =
        Object.keys(bodyPayload).length > 0
          ? await fetch(`/api/transfers/${transferId}/reveal`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyPayload),
          })
          : await fetch(`/api/transfers/${transferId}/reveal`, {
            method: "POST",
          });

      if (revealRes.status === 401) {
        const errPayload = (await revealRes.json().catch(() => null)) as {
          error?: string;
          attempts_remaining?: number;
        } | null;

        if (
          errPayload?.error === "INVALID_OTP" ||
          errPayload?.error === "OTP_REQUIRED"
        ) {
          setOtpInput("");
          setOtpError({
            code: errPayload.error,
            attemptsRemaining:
              typeof errPayload.attempts_remaining === "number"
                ? errPayload.attempts_remaining
                : 0,
          });
          setState({ kind: "ready" });
          return;
        }

        setPinInput("");
        setPinError({
          attemptsRemaining:
            typeof errPayload?.attempts_remaining === "number"
              ? errPayload.attempts_remaining
              : 1,
        });
        setState({ kind: "ready" });
        return;
      }

      if (revealRes.status === 410 || revealRes.status === 404) {
        setPinInput("");
        setOtpInput("");
        setState({ kind: "unavailable" });
        return;
      }

      if (!revealRes.ok) {
        throw new Error(`Reveal request failed (HTTP ${revealRes.status}).`);
      }

      const revealData = (await revealRes.json()) as RevealApiResponse;
      if (isSplitKey) {
        if (!revealData.server_key_share) {
          throw new Error("Server key share was not released.");
        }
        serverKeyShare = decodeBase64Url(revealData.server_key_share);
      }

      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        revealData.transfer_uuid,
        pinKey ?? undefined,
        serverKeyShare ?? undefined,
      );
      setPinInput("");
      setOtpInput("");

      const metadata = await decryptMetadata(
        decodeBase64Url(revealData.encrypted_metadata),
        metadataKey,
        revealData.transfer_uuid,
      );

      if (revealData.download_urls.length !== metadata.chunkCount) {
        throw new Error("Chunk count mismatch between metadata and storage.");
      }

      const totalChunks = metadata.chunkCount;
      const strategy = resolveDownloadStrategy({
        totalSizeBytes: metadata.originalSizeBytes,
        opfsAvailable: opfsAvailableRef.current,
        isSecret: metadata.kind === "secret",
      });

      if (strategy === "opfs") {
        setState({
          kind: "decrypting",
          completedChunks: 0,
          totalChunks,
          label: `Streaming chunk 1 of ${totalChunks} via OPFS Web Worker...`,
        });

        const opfsResult = await streamDecryptToOpfs({
          transferUuid: revealData.transfer_uuid,
          mtk,
          pinKey,
          serverKeyShare,
          downloadUrls: revealData.download_urls,
          expectedChunkCount: totalChunks,
          onProgress: (completedChunks, total) => {
            setState({
              kind: "decrypting",
              completedChunks,
              totalChunks: total,
              label: `Streaming & decrypting chunk ${completedChunks} of ${total} into OPFS...`,
            });
          },
        });

        opfsTempFilenameRef.current = opfsResult.tempFilename;

        if (revealData.burn_after_view) {
          void fetch(`/api/transfers/${revealData.transfer_uuid}/confirm-burn`, {
            method: "POST",
          }).catch(() => undefined);
        }

        const files = normalizeTransferFiles(
          metadata,
          "gateward-decrypted-file",
        );
        setPreviewEntry(null);
        setState({
          kind: "revealed_files",
          storage: "opfs",
          files,
          chunks: null,
          opfsFile: opfsResult.file,
          tempFilename: opfsResult.tempFilename,
          opfsWarning: null,
          metadata,
          burnAfterView: revealData.burn_after_view,
        });
        return;
      }

      setState({
        kind: "decrypting",
        completedChunks: 0,
        totalChunks,
        label: `Downloading & decrypting chunk 1 of ${totalChunks}...`,
      });

      async function* streamCiphertextChunks(): AsyncGenerator<Uint8Array> {
        for (let i = 0; i < revealData.download_urls.length; i++) {
          const url = revealData.download_urls[i];
          if (!url) {
            throw new Error(`Missing download URL for chunk ${i}.`);
          }
          setState({
            kind: "decrypting",
            completedChunks: i,
            totalChunks,
            label: `Downloading & decrypting chunk ${i + 1} of ${totalChunks}...`,
          });

          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Failed to download encrypted chunk ${i + 1} (HTTP ${chunkRes.status}).`,
            );
          }
          const buffer = await chunkRes.arrayBuffer();
          yield new Uint8Array(buffer);
        }
      }

      const decryptedParts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of decryptChunks(streamCiphertextChunks(), {
        payloadKey,
        transferUuid: revealData.transfer_uuid,
        expectedChunkCount: totalChunks,
      })) {
        decryptedParts.push(part.plaintext);
        setState({
          kind: "decrypting",
          completedChunks: part.chunkIndex + 1,
          totalChunks,
          label: `Verified chunk ${part.chunkIndex + 1} of ${totalChunks}`,
        });
      }

      if (revealData.burn_after_view) {
        void fetch(`/api/transfers/${revealData.transfer_uuid}/confirm-burn`, {
          method: "POST",
        }).catch(() => undefined);
      }

      if (metadata.kind === "secret") {
        const combined = await collectDecryptedBytes(
          (async function* () {
            for (let i = 0; i < decryptedParts.length; i++) {
              yield {
                chunkIndex: i,
                totalChunks,
                isLastChunk: i === decryptedParts.length - 1,
                plaintext: decryptedParts[i]!,
              };
            }
          })(),
        );
        zeroByteBuffers(decryptedParts);
        const secretText = new TextDecoder("utf-8", { fatal: true }).decode(
          combined,
        );
        combined.fill(0);
        setShowSecret(false);
        setState({
          kind: "revealed_secret",
          secretText,
          metadata,
          burnAfterView: revealData.burn_after_view,
        });
      } else {
        if (decryptedChunksRef.current.length > 0) {
          zeroByteBuffers(decryptedChunksRef.current);
        }
        decryptedChunksRef.current = decryptedParts;
        const files = normalizeTransferFiles(metadata, "gateward-decrypted-file");

        setPreviewEntry(null);
        setState({
          kind: "revealed_files",
          storage: "ram",
          files,
          chunks: decryptedParts,
          opfsFile: null,
          tempFilename: null,
          opfsWarning:
            strategy === "ram_with_warning"
              ? "OPFS streaming is unavailable in this browser context (for example, Private Browsing). Payload is held in browser RAM."
              : null,
          metadata,
          burnAfterView: revealData.burn_after_view,
        });
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Decryption failed. The key may be invalid or the payload tampered with.";
      setState({ kind: "error", message });
    } finally {
      if (pinKey) {
        pinKey.fill(0);
      }
      if (serverKeyShare) {
        serverKeyShare.fill(0);
      }
    }
  }

  function handleDownloadEntry(entry: BundleFileEntry) {
    if (state.kind !== "revealed_files") return;

    let blob: Blob;
    if (state.storage === "opfs" && state.opfsFile) {
      blob = state.opfsFile.slice(
        entry.byteOffset,
        entry.byteOffset + entry.byteLength,
        entry.mimeType || "application/octet-stream",
      );
    } else if (state.chunks) {
      const slices = extractFileSlices(
        state.chunks,
        entry.byteOffset,
        entry.byteLength,
      );
      blob = new Blob(slices, {
        type: entry.mimeType || "application/octet-stream",
      });
    } else {
      return;
    }

    const objectUrl = URL.createObjectURL(blob);
    activeDownloadUrlsRef.current.add(objectUrl);

    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = entry.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      activeDownloadUrlsRef.current.delete(objectUrl);
    }, 10_000);
  }

  function handleDownloadAllEntries() {
    if (state.kind !== "revealed_files") return;
    for (const entry of state.files) {
      handleDownloadEntry(entry);
    }
  }

  async function handleWipeTempStorage() {
    if (state.kind !== "revealed_files") return;
    if (state.tempFilename) {
      const target = state.tempFilename;
      opfsTempFilenameRef.current = null;
      await wipeOpfsTempFileInWorker(target);
    }
    if (decryptedChunksRef.current.length > 0) {
      zeroByteBuffers(decryptedChunksRef.current);
      decryptedChunksRef.current = [];
    }
    setState({ kind: "unavailable" });
  }

  if (state.kind === "initializing") {
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center">
        <p className="font-mono text-xs text-muted">
          Checking local decryption key...
        </p>
      </div>
    );
  }

  if (state.kind === "missing_key") {
    return (
      <div className="rounded-lg border border-warning/30 bg-surface p-8">
        <p className="font-mono text-xs tracking-widest text-warning uppercase">
          Incomplete Link
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-50">
          Decryption key missing
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400">
          This link is incomplete. The decryption key is missing from the URL.
        </p>
      </div>
    );
  }

  if (state.kind === "unavailable") {
    return (
      <div className="rounded-lg border border-border bg-surface p-8">
        <p className="font-mono text-xs tracking-widest text-muted uppercase">
          Transfer Unavailable
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-50">
          No longer available
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400">
          This transfer is no longer available. It may have expired, been
          viewed already, or been revoked by the sender.
        </p>
      </div>
    );
  }

  if (state.kind === "ready") {
    const isSplitKey = initialDeliveryMode === "split_key_email";
    const splitReadyToDecrypt = /^\d{6}$/.test(otpInput.trim());

    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleRevealClick();
        }}
        className="rounded-lg border border-border bg-surface p-8"
      >
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          {isSplitKey ? "Split-Key Verified Handoff" : "Zero-Knowledge Handoff"}
        </p>
        <h1 className="mt-2 text-2xl font-semibold text-zinc-50">
          {isSplitKey
            ? "Verify your email to unlock decryption."
            : "You have an encrypted secret or file waiting."}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400">
          {isSplitKey
            ? "Your link contains only KeyA. Confirm your recipient email address with a 6-digit verification code so Gateward can release KeyB and decrypt locally in your browser."
            : "Decryption happens strictly inside your browser using the key from your link. Nothing is fetched until you click below."}
        </p>

        {initialBurnAfterView && (
          <div className="mt-5 rounded-md border border-warning/40 bg-warning/10 p-4 text-sm text-amber-200">
            This payload will permanently self-destruct immediately after you
            reveal it.
          </div>
        )}

        {isSplitKey && (
          <div className="mt-6 space-y-4 rounded-md border border-border bg-canvas p-5">
            <div>
              <label
                htmlFor="reveal-otp-email"
                className="block font-mono text-xs text-muted uppercase"
              >
                Step 1 · Recipient Email Address
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <input
                  id="reveal-otp-email"
                  type="email"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  placeholder="Enter your email address"
                  className="flex-1 rounded-md border border-border bg-surface px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!recipientEmail.trim() || isSendingOtp}
                  onClick={() => void handleRequestOtp()}
                  className="shrink-0 rounded-md border border-border bg-elevated px-4 py-2 text-xs font-semibold text-zinc-100 transition-colors hover:border-accent/60 hover:text-accent disabled:opacity-40"
                >
                  {isSendingOtp
                    ? "Sending Code..."
                    : otpRequested
                      ? "Resend 6-Digit Code"
                      : "Send 6-Digit Code"}
                </button>
              </div>
              {otpNotice && (
                <p role="status" className="mt-2 text-xs text-emerald-300">
                  {otpNotice}
                </p>
              )}
            </div>

            <div className="border-t border-border pt-4">
              <label
                htmlFor="reveal-otp-code"
                className="block font-mono text-xs text-muted uppercase"
              >
                Step 2 · 6-Digit Verification Code
              </label>
              <input
                id="reveal-otp-code"
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                autoComplete="one-time-code"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder="123456"
                className="mt-1.5 w-44 rounded-md border border-border bg-surface px-3.5 py-2 font-mono text-base tracking-[0.25em] text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
              {otpError && (
                <p role="alert" className="mt-2 text-xs font-medium text-danger">
                  {otpError.code === "OTP_REQUIRED" ||
                    otpError.attemptsRemaining === 0
                    ? "Request a 6-digit verification code above before revealing."
                    : `Invalid verification code. ${otpError.attemptsRemaining} ${otpError.attemptsRemaining === 1 ? "attempt" : "attempts"} remaining for this code.`}
                </p>
              )}
            </div>
          </div>
        )}

        {initialPinRequired && (
          <div className="mt-5 space-y-2">
            <label
              htmlFor="reveal-pin-input"
              className="block font-mono text-xs text-muted uppercase"
            >
              2FA PIN Required
            </label>
            <input
              id="reveal-pin-input"
              type="password"
              required
              autoComplete="off"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Enter sender-provided PIN"
              className="w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />
            {pinError && (
              <p role="alert" className="text-xs font-medium text-danger">
                Incorrect PIN. {pinError.attemptsRemaining}{" "}
                {pinError.attemptsRemaining === 1 ? "attempt" : "attempts"}{" "}
                remaining before this transfer auto-burns.
              </p>
            )}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
          <span className="font-mono text-xs text-muted">
            ID: {transferId}
          </span>
          <button
            type="submit"
            disabled={
              (isSplitKey && !splitReadyToDecrypt) ||
              (initialPinRequired && pinInput.length === 0)
            }
            className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            Reveal &amp; Decrypt
          </button>
        </div>
      </form>
    );
  }

  if (state.kind === "decrypting") {
    const percent =
      state.totalChunks > 0
        ? Math.round((state.completedChunks / state.totalChunks) * 100)
        : 0;
    return (
      <div className="rounded-lg border border-border bg-surface p-8">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Local Web Crypto Decryption
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-50">
          Decrypting transfer...
        </h1>
        <div className="mt-6 rounded-md border border-border bg-canvas p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-200">{state.label}</span>
            <span className="font-mono text-accent">{percent}%</span>
          </div>
          <progress
            value={percent}
            max={100}
            aria-label={state.label}
            className="gw-progress mt-2.5 block"
          />
        </div>
      </div>
    );
  }

  if (state.kind === "revealed_secret") {
    return (
      <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
          <div>
            <span className="inline-flex items-center gap-2 rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
              AES-256-GCM integrity verified
            </span>
            <h1 className="mt-3 text-xl font-semibold text-zinc-50">
              Decrypted Secret
            </h1>
          </div>
          {state.burnAfterView && (
            <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning">
              BURNED ON REVEAL
            </span>
          )}
        </div>

        <div className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs text-muted uppercase">
              Plaintext ({formatBytes(state.metadata.originalSizeBytes)})
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <ClipboardCountdownPill
                status={clipboard.status}
                secondsLeft={clipboard.secondsLeft}
                onClearNow={() => void clipboard.clearNow()}
              />
              <button
                type="button"
                onClick={() => setShowSecret((prev) => !prev)}
                className="rounded border border-border bg-elevated px-3 py-1 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500"
              >
                {showSecret ? "Hide" : "Show"}
              </button>
              <button
                type="button"
                onClick={() => void clipboard.copyWithAutoClear(state.secretText)}
                className="rounded bg-accent px-3 py-1 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                Copy to Clipboard
              </button>
            </div>
          </div>

          {clipboard.errorMessage && (
            <p className="mt-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {clipboard.errorMessage}
            </p>
          )}

          <pre className="mt-3 max-h-96 overflow-auto rounded-md border border-border bg-canvas p-4 font-mono text-sm break-all whitespace-pre-wrap text-zinc-100">
            {showSecret
              ? state.secretText
              : "•".repeat(Math.min(Math.max(state.secretText.length, 16), 48))}
          </pre>
        </div>
      </div>
    );
  }

  if (state.kind === "revealed_files") {
    return (
      <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
          <div>
            <span className="inline-flex items-center gap-2 rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
              AES-256-GCM integrity verified
            </span>
            <h1 className="mt-3 text-xl font-semibold text-zinc-50">
              {state.files.length === 1
                ? "File Decrypted in RAM"
                : `Encrypted Bundle Decrypted (${state.files.length} files)`}
            </h1>
            <p className="mt-1 font-mono text-xs text-muted">
              Total size: {formatBytes(state.metadata.originalSizeBytes)} ·{" "}
              {state.storage === "opfs"
                ? "Streamed via OPFS Web Worker (~25 MiB peak RAM)"
                : "Held in browser RAM only"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {state.burnAfterView && (
              <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning">
                BURNED ON REVEAL
              </span>
            )}
            {state.storage === "opfs" && (
              <button
                type="button"
                onClick={() => void handleWipeTempStorage()}
                className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs font-medium text-danger hover:bg-danger/20"
              >
                Wipe OPFS Temp File
              </button>
            )}
            {state.files.length > 1 && (
              <button
                type="button"
                onClick={handleDownloadAllEntries}
                className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                Download All ({state.files.length})
              </button>
            )}
          </div>
        </div>

        {state.opfsWarning && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-xs text-amber-200"
          >
            {state.opfsWarning}
          </div>
        )}

        <ul className="mt-6 divide-y divide-border rounded-md border border-border bg-canvas">
          {state.files.map((entry, idx) => {
            const previewInfo = classifyPreviewableFile(
              entry.name,
              entry.mimeType,
              entry.size,
            );
            const canPreview =
              state.chunks !== null && previewInfo.kind !== "unsupported";

            return (
              <li
                key={`${entry.name}-${entry.byteOffset}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm text-zinc-100">
                    {entry.name}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">
                    {formatBytes(entry.size)}
                    {canPreview ? ` · ${previewInfo.label} previewable` : ""}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {canPreview && (
                    <button
                      type="button"
                      onClick={() => setPreviewEntry(entry)}
                      className="rounded border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
                    >
                      Preview in RAM
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDownloadEntry(entry)}
                    className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                  >
                    {state.storage === "opfs" ? "Save Decrypted File" : "Download"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <FilePreviewModal
          file={state.chunks !== null ? previewEntry : null}
          decryptedChunks={state.chunks}
          onClose={() => setPreviewEntry(null)}
          onDownload={handleDownloadEntry}
        />
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-danger/40 bg-surface p-8">
      <p className="font-mono text-xs tracking-widest text-danger uppercase">
        Decryption Failed
      </p>
      <h1 className="mt-2 text-xl font-semibold text-zinc-50">
        Unable to verify or decrypt transfer
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-zinc-400">
        {state.message}
      </p>
    </div>
  );
}
