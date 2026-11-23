"use client";

import { useEffect, useRef, useState } from "react";
import {
  collectDecryptedBytes,
  decodeBase64Url,
  decodeMasterTransferKey,
  decryptChunks,
  decryptMetadata,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  type TransferMetadata,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";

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
      kind: "revealed_file";
      filename: string;
      downloadUrl: string;
      metadata: TransferMetadata;
      burnAfterView: boolean;
    }
  | { kind: "error"; message: string };

interface RevealApiResponse {
  transfer_uuid: string;
  encrypted_metadata: string;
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
  initialPinRequired: boolean;
  initialPinSalt: string | null;
}

export function RevealTransferClient({
  transferId,
  initialAvailable,
  initialBurnAfterView,
  initialPinRequired,
  initialPinSalt,
}: RevealTransferClientProps) {
  const hasInitializedRef = useRef(false);
  const mtkRef = useRef<Uint8Array | null>(null);
  const fileUrlRef = useRef<string | null>(null);

  const [state, setState] = useState<RevealViewState>({ kind: "initializing" });
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<{ attemptsRemaining: number } | null>(
    null,
  );
  const [showSecret, setShowSecret] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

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

    queueMicrotask(() => {
      setState(nextState);
    });
  }, [initialAvailable]);

  useEffect(() => {
    const clearSecrets = () => {
      if (fileUrlRef.current) {
        URL.revokeObjectURL(fileUrlRef.current);
        fileUrlRef.current = null;
      }
      if (mtkRef.current) {
        mtkRef.current.fill(0);
        mtkRef.current = null;
      }
    };

    window.addEventListener("pagehide", clearSecrets);
    return () => {
      window.removeEventListener("pagehide", clearSecrets);
    };
  }, []);

  async function handleRevealClick() {
    const mtk = mtkRef.current;
    if (!mtk) {
      setState({ kind: "missing_key" });
      return;
    }

    if (initialPinRequired && pinInput.length === 0) {
      return;
    }

    setPinError(null);
    setState({
      kind: "decrypting",
      completedChunks: 0,
      totalChunks: 1,
      label: initialPinRequired
        ? "Deriving 2FA PIN verifier locally..."
        : "Requesting encrypted payload...",
    });

    let pinKey: Uint8Array | null = null;
    try {
      let revealRes: Response;
      if (initialPinRequired) {
        if (!initialPinSalt) {
          throw new Error("Transfer PIN metadata is incomplete.");
        }
        const splitPin = await deriveSplitPinKeys(
          pinInput,
          decodeBase64Url(initialPinSalt),
        );
        pinKey = splitPin.pinKey;
        setState({
          kind: "decrypting",
          completedChunks: 0,
          totalChunks: 1,
          label: "Verifying 2FA PIN...",
        });
        revealRes = await fetch(`/api/transfers/${transferId}/reveal`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pin_auth_verifier: encodeBase64Url(splitPin.pinAuthVerifier),
          }),
        });
      } else {
        revealRes = await fetch(`/api/transfers/${transferId}/reveal`, {
          method: "POST",
        });
      }

      if (revealRes.status === 401) {
        const errPayload = (await revealRes.json().catch(() => null)) as {
          attempts_remaining?: number;
        } | null;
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
        setState({ kind: "unavailable" });
        return;
      }

      if (!revealRes.ok) {
        throw new Error(`Reveal request failed (HTTP ${revealRes.status}).`);
      }

      const revealData = (await revealRes.json()) as RevealApiResponse;
      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        revealData.transfer_uuid,
        pinKey ?? undefined,
      );
      setPinInput("");

      const metadata = await decryptMetadata(
        decodeBase64Url(revealData.encrypted_metadata),
        metadataKey,
        revealData.transfer_uuid,
      );

      if (revealData.download_urls.length !== metadata.chunkCount) {
        throw new Error("Chunk count mismatch between metadata and storage.");
      }

      const totalChunks = metadata.chunkCount;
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
        const secretText = new TextDecoder("utf-8", { fatal: true }).decode(
          combined,
        );
        setShowSecret(false);
        setState({
          kind: "revealed_secret",
          secretText,
          metadata,
          burnAfterView: revealData.burn_after_view,
        });
      } else {
        const blobParts: BlobPart[] = decryptedParts.map((part) => part);
        const blob = new Blob(blobParts, {
          type: metadata.mimeType || "application/octet-stream",
        });
        if (fileUrlRef.current) {
          URL.revokeObjectURL(fileUrlRef.current);
        }
        const objectUrl = URL.createObjectURL(blob);
        fileUrlRef.current = objectUrl;
        const filename = metadata.filename || "gateward-decrypted-file";

        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();

        setState({
          kind: "revealed_file",
          filename,
          downloadUrl: objectUrl,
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
    }
  }

  async function handleCopySecret(secretText: string) {
    try {
      await navigator.clipboard.writeText(secretText);
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // Ignore clipboard permission errors cleanly
    }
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
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleRevealClick();
        }}
        className="rounded-lg border border-border bg-surface p-8"
      >
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Zero-Knowledge Handoff
        </p>
        <h1 className="mt-2 text-2xl font-semibold text-zinc-50">
          You have an encrypted secret or file waiting.
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400">
          Decryption happens strictly inside your browser using the key from
          your link. Nothing is fetched until you click below.
        </p>

        {initialBurnAfterView && (
          <div className="mt-5 rounded-md border border-warning/40 bg-warning/10 p-4 text-sm text-amber-200">
            This payload will permanently self-destruct immediately after you
            reveal it.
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
            disabled={initialPinRequired && pinInput.length === 0}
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
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-elevated">
            <div
              className="h-full bg-accent transition-all duration-200"
              style={{ width: `${percent}%` }}
            />
          </div>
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
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">
              Plaintext ({formatBytes(state.metadata.originalSizeBytes)})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSecret((prev) => !prev)}
                className="rounded border border-border bg-elevated px-3 py-1 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500"
              >
                {showSecret ? "Hide" : "Show"}
              </button>
              <button
                type="button"
                onClick={() => handleCopySecret(state.secretText)}
                className="rounded bg-accent px-3 py-1 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                {copiedSecret ? "Copied" : "Copy to Clipboard"}
              </button>
            </div>
          </div>

          <pre className="mt-3 max-h-96 overflow-auto rounded-md border border-border bg-canvas p-4 font-mono text-sm break-all whitespace-pre-wrap text-zinc-100">
            {showSecret
              ? state.secretText
              : "•".repeat(Math.min(Math.max(state.secretText.length, 16), 48))}
          </pre>
        </div>
      </div>
    );
  }

  if (state.kind === "revealed_file") {
    return (
      <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
          <div>
            <span className="inline-flex items-center gap-2 rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
              AES-256-GCM integrity verified
            </span>
            <h1 className="mt-3 text-xl font-semibold text-zinc-50">
              File Decrypted
            </h1>
          </div>
          {state.burnAfterView && (
            <span className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning">
              BURNED ON REVEAL
            </span>
          )}
        </div>

        <dl className="mt-6 grid gap-4 rounded-md border border-border bg-canvas p-4 sm:grid-cols-2">
          <div>
            <dt className="font-mono text-xs text-muted uppercase">Filename</dt>
            <dd className="mt-1 font-mono text-sm break-all text-zinc-100">
              {state.filename}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-xs text-muted uppercase">Size</dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              {formatBytes(state.metadata.originalSizeBytes)}
            </dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
          <p className="text-xs text-zinc-400">
            Your browser download should start automatically.
          </p>
          <a
            href={state.downloadUrl}
            download={state.filename}
            className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            Download Again
          </a>
        </div>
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
