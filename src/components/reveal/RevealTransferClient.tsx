"use client";

import { useEffect, useRef, useState } from "react";
import { type RevealAckConfig } from "@/components/reveal/RevealAckCard";
import { type RevealAttestationConfig } from "@/components/reveal/RevealAttestationCard";
import { RevealEmbargoCard } from "@/components/reveal/RevealEmbargoCard";
import { RevealGateCard } from "@/components/reveal/RevealGateCard";
import {
  RevealFilesView,
  RevealSecretView,
} from "@/components/reveal/RevealPayloadView";
import { AlertBanner, Badge, Card, ProgressBar } from "@/components/ui";
import {
  type BundleFileEntry,
  collectDecryptedBytes,
  computeBundleAttestationSha256Hex,
  computeBytesSha256Hex,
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
import {
  consumeFragmentKey,
  forgetFragmentKey,
  scheduleFragmentKeyEviction,
} from "@/lib/security/fragment-key-cache";
import { buildPowHeaders } from "@/lib/security/pow-client";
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
  | { kind: "embargoed"; availableAt: string }
  | { kind: "ready" }
  | {
      kind: "decrypting";
      completedChunks: number;
      totalChunks: number;
      label: string;
    }
  | {
      kind: "revealed_secret";
      secretText: string;
      metadata: TransferMetadata;
      burnAfterView: boolean;
      maxDownloads: number | null;
      downloadsRemaining: number | null;
      watermarkPreview: boolean;
      revealedAtIso: string;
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
      maxDownloads: number | null;
      downloadsRemaining: number | null;
      watermarkPreview: boolean;
      revealedAtIso: string;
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
  max_downloads?: number | null;
  downloads_remaining?: number | null;
  is_final_download?: boolean;
  sender_public_key?: string;
  ack_token?: string;
  ack_submitted?: boolean;
  require_attestation?: boolean;
  required_attestation_count?: number;
  attestation_count?: number;
  attest_token?: string;
  attestation_submitted?: boolean;
  attestations?: Array<{
    receipt: {
      version: "gateward-attestation-v1";
      transfer_id: string;
      payload_sha256_hex: string;
      statement_text: string;
      signer_label: string | null;
      attested_at: string;
      issued_at: string;
      key_id: string;
      attestation_step?: number;
      required_attestation_count?: number;
      previous_attestation_hash?: string | null;
    };
    algorithm: "Ed25519";
    key_id: string;
    public_key: string;
    signature: string;
  }>;
  watermark_preview?: boolean;
  expires_at: string;
  download_urls: string[];
}

interface RevealTransferClientProps {
  transferId: string;
  initialAvailable: boolean;
  initialBurnAfterView: boolean;
  initialMaxDownloads?: number | null;
  initialDownloadsRemaining?: number | null;
  initialAvailableAt?: string | null;
  initialDeliveryMode: "magic_link" | "split_key_email";
  initialPinRequired: boolean;
  initialPinSalt: string | null;
  initialWatermarkPreview?: boolean;
}

export function RevealTransferClient({
  transferId,
  initialAvailable,
  initialBurnAfterView,
  initialMaxDownloads = null,
  initialDownloadsRemaining = null,
  initialAvailableAt = null,
  initialDeliveryMode,
  initialPinRequired,
  initialPinSalt,
  initialWatermarkPreview = false,
}: RevealTransferClientProps) {
  const mtkRef = useRef<Uint8Array | null>(null);
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const opfsAvailableRef = useRef(false);
  const opfsTempFilenameRef = useRef<string | null>(null);

  const [state, setState] = useState<RevealViewState>({ kind: "initializing" });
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
  const [embargoNowMs, setEmbargoNowMs] = useState(() => Date.now());
  const [ackConfig, setAckConfig] = useState<RevealAckConfig | null>(null);
  const [attestConfig, setAttestConfig] =
    useState<RevealAttestationConfig | null>(null);

  useEffect(() => {
    const fragmentScope = `transfer:${transferId}`;

    // Reads #<key> into RAM and strips it from the address bar. The key is parked
    // in a module-level Map first so React Strict Mode remounts in `next dev`
    // (which re-run this effect after the hash is gone) can still recover it.
    const encodedKey = consumeFragmentKey(fragmentScope);

    let nextState: RevealViewState;
    if (!encodedKey) {
      nextState = { kind: "missing_key" };
    } else {
      try {
        mtkRef.current?.fill(0);
        mtkRef.current = decodeMasterTransferKey(encodedKey);
        if (!initialAvailable) {
          nextState = { kind: "unavailable" };
        } else if (
          initialAvailableAt &&
          new Date(initialAvailableAt).getTime() > Date.now()
        ) {
          nextState = { kind: "embargoed", availableAt: initialAvailableAt };
        } else {
          nextState = { kind: "ready" };
        }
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
      setState((prev) => (prev.kind === "initializing" ? nextState : prev));
    });

    const handlePageHide = () => {
      forgetFragmentKey(fragmentScope);
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      // Deferred so a Strict Mode remount can reclaim the key; a real unmount evicts it.
      scheduleFragmentKeyEviction(fragmentScope);
    };
  }, [transferId, initialAvailable, initialAvailableAt]);

  useEffect(() => {
    if (state.kind !== "embargoed") {
      return;
    }
    const targetMs = new Date(state.availableAt).getTime();
    const timer = window.setInterval(() => {
      const now = Date.now();
      setEmbargoNowMs(now);
      if (now >= targetMs) {
        setState({ kind: "ready" });
      }
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [state]);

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
      const powHeaders = await buildPowHeaders("otp_request");
      const res = await fetch(`/api/transfers/${transferId}/otp/request`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...powHeaders,
        },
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

      if (revealRes.status === 425) {
        const errPayload = (await revealRes.json().catch(() => null)) as {
          available_at?: string;
        } | null;
        if (errPayload?.available_at) {
          setEmbargoNowMs(Date.now());
          setState({ kind: "embargoed", availableAt: errPayload.available_at });
          return;
        }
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
      if (revealData.sender_public_key && revealData.ack_token) {
        setAckConfig({
          senderPublicKey: revealData.sender_public_key,
          ackToken: revealData.ack_token,
          alreadySubmitted: Boolean(revealData.ack_submitted),
        });
      }
      const shouldConfirmBurn =
        revealData.is_final_download === true ||
        (revealData.is_final_download === undefined &&
          revealData.burn_after_view);
      const maxDownloads = revealData.max_downloads ?? null;
      const downloadsRemaining = revealData.downloads_remaining ?? null;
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

        if (shouldConfirmBurn) {
          void fetch(
            `/api/transfers/${revealData.transfer_uuid}/confirm-burn`,
            {
              method: "POST",
            },
          ).catch(() => undefined);
        }

        const files = normalizeTransferFiles(
          metadata,
          "gateward-decrypted-file",
        );
        if (
          revealData.require_attestation &&
          (revealData.attest_token || revealData.attestation_submitted)
        ) {
          const digestHex = await computeBundleAttestationSha256Hex({
            files,
            opfsFile: opfsResult.file,
          });
          setAttestConfig({
            attestToken: revealData.attest_token ?? null,
            payloadSha256Hex: digestHex,
            alreadySubmitted: Boolean(revealData.attestation_submitted),
            requiredCount: revealData.required_attestation_count ?? 1,
            initialAttestations: revealData.attestations ?? [],
          });
        }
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
          maxDownloads,
          downloadsRemaining,
          watermarkPreview: Boolean(
            revealData.watermark_preview ?? initialWatermarkPreview,
          ),
          revealedAtIso: new Date().toISOString(),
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

      if (shouldConfirmBurn) {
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
        const secretDigestHex =
          revealData.require_attestation &&
          (revealData.attest_token || revealData.attestation_submitted)
            ? await computeBytesSha256Hex(combined)
            : null;
        const secretText = new TextDecoder("utf-8", { fatal: true }).decode(
          combined,
        );
        combined.fill(0);
        if (
          secretDigestHex &&
          revealData.require_attestation &&
          (revealData.attest_token || revealData.attestation_submitted)
        ) {
          setAttestConfig({
            attestToken: revealData.attest_token ?? null,
            payloadSha256Hex: secretDigestHex,
            alreadySubmitted: Boolean(revealData.attestation_submitted),
            requiredCount: revealData.required_attestation_count ?? 1,
            initialAttestations: revealData.attestations ?? [],
          });
        }
        setState({
          kind: "revealed_secret",
          secretText,
          metadata,
          burnAfterView: revealData.burn_after_view,
          maxDownloads,
          downloadsRemaining,
          watermarkPreview: Boolean(
            revealData.watermark_preview ?? initialWatermarkPreview,
          ),
          revealedAtIso: new Date().toISOString(),
        });
      } else {
        if (decryptedChunksRef.current.length > 0) {
          zeroByteBuffers(decryptedChunksRef.current);
        }
        decryptedChunksRef.current = decryptedParts;
        const files = normalizeTransferFiles(
          metadata,
          "gateward-decrypted-file",
        );
        if (
          revealData.require_attestation &&
          (revealData.attest_token || revealData.attestation_submitted)
        ) {
          const digestHex = await computeBundleAttestationSha256Hex({
            files,
            chunks: decryptedParts,
          });
          setAttestConfig({
            attestToken: revealData.attest_token ?? null,
            payloadSha256Hex: digestHex,
            alreadySubmitted: Boolean(revealData.attestation_submitted),
            requiredCount: revealData.required_attestation_count ?? 1,
            initialAttestations: revealData.attestations ?? [],
          });
        }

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
          maxDownloads,
          downloadsRemaining,
          watermarkPreview: Boolean(
            revealData.watermark_preview ?? initialWatermarkPreview,
          ),
          revealedAtIso: new Date().toISOString(),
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
      <Card padding="lg">
        <ProgressBar
          label="Checking local decryption key..."
          detail="Web Crypto"
          indeterminate
        />
      </Card>
    );
  }

  if (state.kind === "missing_key") {
    return (
      <Card variant="warning" padding="lg">
        <Badge variant="warning" size="sm">
          Incomplete Link
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          Decryption key missing
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          This link is incomplete. The decryption key is missing from the URL.
        </p>
      </Card>
    );
  }

  if (state.kind === "unavailable") {
    return (
      <Card padding="lg">
        <Badge variant="neutral" size="sm">
          Transfer Unavailable
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          No longer available
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          This transfer is no longer available. It may have expired, been viewed
          already, or been revoked by the sender.
        </p>
      </Card>
    );
  }

  if (state.kind === "embargoed") {
    return (
      <RevealEmbargoCard availableAt={state.availableAt} nowMs={embargoNowMs} />
    );
  }

  if (state.kind === "ready") {
    return (
      <RevealGateCard
        transferId={transferId}
        isSplitKey={initialDeliveryMode === "split_key_email"}
        burnAfterView={initialBurnAfterView}
        maxDownloads={initialMaxDownloads}
        downloadsRemaining={initialDownloadsRemaining}
        pinRequired={initialPinRequired}
        recipientEmail={recipientEmail}
        onRecipientEmailChange={setRecipientEmail}
        isSendingOtp={isSendingOtp}
        otpRequested={otpRequested}
        otpNotice={otpNotice}
        onRequestOtp={() => void handleRequestOtp()}
        otpInput={otpInput}
        onOtpInputChange={setOtpInput}
        otpError={otpError}
        pinInput={pinInput}
        onPinInputChange={setPinInput}
        pinError={pinError}
        onReveal={() => void handleRevealClick()}
      />
    );
  }

  if (state.kind === "decrypting") {
    return (
      <Card padding="lg" className="space-y-4">
        <Badge variant="accent" size="sm" dot>
          Local Web Crypto Decryption
        </Badge>
        <h1 className="text-xl font-semibold text-fg">Decrypting transfer...</h1>
        <div className="rounded-md border border-border bg-surface-subtle p-4">
          <ProgressBar
            label={state.label}
            value={state.completedChunks}
            max={Math.max(1, state.totalChunks)}
          />
        </div>
      </Card>
    );
  }

  if (state.kind === "revealed_secret") {
    return (
      <RevealSecretView
        transferId={transferId}
        secretText={state.secretText}
        metadata={state.metadata}
        burnAfterView={state.burnAfterView}
        maxDownloads={state.maxDownloads}
        downloadsRemaining={state.downloadsRemaining}
        watermarkPreview={state.watermarkPreview}
        revealedAtIso={state.revealedAtIso}
        ackConfig={ackConfig}
        attestConfig={attestConfig}
      />
    );
  }

  if (state.kind === "revealed_files") {
    return (
      <RevealFilesView
        transferId={transferId}
        storage={state.storage}
        files={state.files}
        chunks={state.chunks}
        opfsWarning={state.opfsWarning}
        metadata={state.metadata}
        burnAfterView={state.burnAfterView}
        maxDownloads={state.maxDownloads}
        downloadsRemaining={state.downloadsRemaining}
        watermarkPreview={state.watermarkPreview}
        revealedAtIso={state.revealedAtIso}
        ackConfig={ackConfig}
        attestConfig={attestConfig}
        onDownloadEntry={handleDownloadEntry}
        onDownloadAll={handleDownloadAllEntries}
        onWipeTempStorage={() => void handleWipeTempStorage()}
      />
    );
  }

  return (
    <Card variant="danger" padding="lg" className="space-y-3">
      <Badge variant="danger" size="sm">
        Decryption Failed
      </Badge>
      <h1 className="text-xl font-semibold text-fg">
        Unable to verify or decrypt transfer
      </h1>
      <AlertBanner variant="danger">{state.message}</AlertBanner>
    </Card>
  );
}
