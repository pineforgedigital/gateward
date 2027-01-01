"use client";

import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { type RevealAckConfig } from "@/components/reveal/RevealAckCard";
import { type RevealAttestationConfig } from "@/components/reveal/RevealAttestationCard";
import type { RevealApiResponse, RevealViewState } from "@/components/reveal/types";
import {
  type BundleFileEntry,
  type TransferMetadata,
  collectDecryptedBytes,
  computeBundleAttestationSha256Hex,
  computeBytesSha256Hex,
  decodeBase64Url,
  decryptChunk,
  decryptMetadata,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encodeBase64Url,
  extractFileSlices,
  normalizeTransferFiles,
  zeroByteBuffers,
} from "@/lib/crypto";
import { buildPowHeaders } from "@/lib/security/pow-client";
import {
  type DownloadStrategy,
  resolveDownloadStrategy,
  streamDecryptToOpfs,
  wipeOpfsTempFileInWorker,
} from "@/lib/transfers/opfs-stream";
import {
  fetchChunkWithRetry,
  isLikelyNetworkError,
  TransferCancelledError,
  TransferController,
  TransferTelemetryTracker,
} from "@/lib/transfers/resilient-transfer";

interface PendingDownloadState {
  strategy: DownloadStrategy;
  revealData: RevealApiResponse;
  metadata: TransferMetadata;
  shouldConfirmBurn: boolean;
  maxDownloads: number | null;
  downloadsRemaining: number | null;
  payloadKey: CryptoKey | null;
  mtkCopy: Uint8Array | null;
  pinKeyCopy: Uint8Array | null;
  serverKeyShareCopy: Uint8Array | null;
  decryptedParts: Uint8Array<ArrayBuffer>[];
  nextChunkIndex: number;
  telemetryTracker: TransferTelemetryTracker;
  opfsTempFilename: string | null;
}

function cloneUint8Array(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

interface UseRevealActionsParams {
  transferId: string;
  initialDeliveryMode: "magic_link" | "split_key_email";
  initialPinRequired: boolean;
  initialPinSalt: string | null;
  initialWatermarkPreview: boolean;
  initialRequireFenceView: boolean;
  state: RevealViewState;
  setState: Dispatch<SetStateAction<RevealViewState>>;
  setEmbargoNowMs: Dispatch<SetStateAction<number>>;
  setAckConfig: Dispatch<SetStateAction<RevealAckConfig | null>>;
  setAttestConfig: Dispatch<SetStateAction<RevealAttestationConfig | null>>;
  mtkRef: MutableRefObject<Uint8Array | null>;
  decryptedChunksRef: MutableRefObject<Uint8Array<ArrayBuffer>[]>;
  activeDownloadUrlsRef: MutableRefObject<Set<string>>;
  opfsAvailableRef: MutableRefObject<boolean>;
  opfsTempFilenameRef: MutableRefObject<string | null>;
}

export function useRevealActions({
  transferId,
  initialDeliveryMode,
  initialPinRequired,
  initialPinSalt,
  initialWatermarkPreview,
  initialRequireFenceView,
  state,
  setState,
  setEmbargoNowMs,
  setAckConfig,
  setAttestConfig,
  mtkRef,
  decryptedChunksRef,
  activeDownloadUrlsRef,
  opfsAvailableRef,
  opfsTempFilenameRef,
}: UseRevealActionsParams) {
  const [recipientEmail, setRecipientEmail] = useState("");
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpNotice, setOtpNotice] = useState<{
    variant: "success" | "danger";
    text: string;
  } | null>(null);
  const [otpInput, setOtpInput] = useState("");
  const [otpError, setOtpError] = useState<{
    code: "OTP_REQUIRED" | "INVALID_OTP";
    attemptsRemaining: number;
  } | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<{ attemptsRemaining: number } | null>(
    null,
  );
  const pendingDownloadRef = useRef<PendingDownloadState | null>(null);
  const downloadControllerRef = useRef<TransferController | null>(null);
  const staggeredDownloadTimersRef = useRef<Set<number>>(new Set());

  const clearStaggeredDownloadTimers = useCallback(() => {
    for (const timerId of staggeredDownloadTimersRef.current) {
      window.clearTimeout(timerId);
    }
    staggeredDownloadTimersRef.current.clear();
  }, []);

  const clearPendingDownload = useCallback(() => {
    if (downloadControllerRef.current) {
      downloadControllerRef.current.cancel();
      downloadControllerRef.current.dispose();
      downloadControllerRef.current = null;
    }
    const pending = pendingDownloadRef.current;
    if (!pending) return;

    if (pending.decryptedParts.length > 0) {
      zeroByteBuffers(pending.decryptedParts);
      pending.decryptedParts = [];
    }
    if (pending.mtkCopy) {
      pending.mtkCopy.fill(0);
      pending.mtkCopy = null;
    }
    if (pending.pinKeyCopy) {
      pending.pinKeyCopy.fill(0);
      pending.pinKeyCopy = null;
    }
    if (pending.serverKeyShareCopy) {
      pending.serverKeyShareCopy.fill(0);
      pending.serverKeyShareCopy = null;
    }
    pending.payloadKey = null;

    if (pending.opfsTempFilename) {
      const leftover = pending.opfsTempFilename;
      pending.opfsTempFilename = null;
      void wipeOpfsTempFileInWorker(leftover);
    }

    pendingDownloadRef.current = null;
  }, []);

  useEffect(() => {
    const handlePageHide = () => {
      clearStaggeredDownloadTimers();
      clearPendingDownload();
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      clearStaggeredDownloadTimers();
      clearPendingDownload();
    };
  }, [clearPendingDownload, clearStaggeredDownloadTimers]);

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
      setOtpNotice({
        variant: "success",
        text:
          data?.message ??
          "If this email matches the intended recipient, a 6-digit verification code has been sent.",
      });
    } catch (error) {
      setOtpNotice({
        variant: "danger",
        text:
          error instanceof Error
            ? error.message
            : "Unable to send verification code.",
      });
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
        ? "Checking your access PIN locally..."
        : isSplitKey
          ? "Verifying 6-digit code..."
          : "Preparing your file...",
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
      clearPendingDownload();

      const controller = new TransferController();
      downloadControllerRef.current = controller;

      const telemetryTracker = new TransferTelemetryTracker({
        totalBytes: metadata.originalSizeBytes,
        totalChunks,
      });

      const pending: PendingDownloadState = {
        strategy,
        revealData,
        metadata,
        shouldConfirmBurn,
        maxDownloads,
        downloadsRemaining,
        payloadKey,
        mtkCopy: strategy === "opfs" ? cloneUint8Array(mtk) : null,
        pinKeyCopy:
          strategy === "opfs" && pinKey ? cloneUint8Array(pinKey) : null,
        serverKeyShareCopy:
          strategy === "opfs" && serverKeyShare
            ? cloneUint8Array(serverKeyShare)
            : null,
        decryptedParts: [],
        nextChunkIndex: 0,
        telemetryTracker,
        opfsTempFilename: null,
      };
      pendingDownloadRef.current = pending;

      await runPendingDownload(pending, controller);
    } catch (error) {
      clearPendingDownload();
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

  async function runPendingDownload(
    pending: PendingDownloadState,
    controller: TransferController,
  ) {
    const { revealData, metadata, strategy } = pending;
    const totalChunks = metadata.chunkCount;

    try {
      if (strategy === "opfs") {
        if (!pending.mtkCopy) {
          throw new Error("Decryption key material is no longer in memory.");
        }
        setState({
          kind: "decrypting",
          completedChunks: 0,
          totalChunks,
          label: `Saving part 1 of ${totalChunks} safely in temporary storage...`,
          telemetry: pending.telemetryTracker.snapshot({
            paused: controller.isPaused(),
            offline: controller.isOffline(),
          }),
        });

        const opfsResult = await streamDecryptToOpfs({
          transferUuid: revealData.transfer_uuid,
          mtk: pending.mtkCopy,
          pinKey: pending.pinKeyCopy,
          serverKeyShare: pending.serverKeyShareCopy,
          downloadUrls: revealData.download_urls,
          expectedChunkCount: totalChunks,
          onProgress: (info) => {
            if (info.retryingChunkIndex !== null && info.retryingChunkIndex !== undefined) {
              pending.telemetryTracker.markRetry();
              setState({
                kind: "decrypting",
                completedChunks: info.completedChunks,
                totalChunks: info.totalChunks,
                label: `Retrying part ${info.retryingChunkIndex + 1} of ${info.totalChunks} (attempt ${info.retryAttempt ?? 1}/${info.maxRetries ?? 4})...`,
                telemetry: pending.telemetryTracker.snapshot({
                  paused: controller.isPaused(),
                  offline: controller.isOffline(),
                  retryingChunkIndex: info.retryingChunkIndex,
                  retryAttempt: info.retryAttempt ?? 0,
                  maxRetries: info.maxRetries ?? 0,
                }),
              });
              return;
            }

            if (info.bytesDecrypted > 0) {
              pending.telemetryTracker.recordChunk(
                info.bytesDecrypted,
                info.completedChunks,
              );
            }
            setState({
              kind: "decrypting",
              completedChunks: info.completedChunks,
              totalChunks: info.totalChunks,
              label: `Saving part ${info.completedChunks} of ${info.totalChunks}...`,
              telemetry: pending.telemetryTracker.snapshot({
                paused: controller.isPaused(),
                offline: controller.isOffline(),
              }),
            });
          },
        });

        opfsTempFilenameRef.current = opfsResult.tempFilename;
        pending.opfsTempFilename = null;

        if (pending.shouldConfirmBurn && revealData.burn_token) {
          void fetch(
            `/api/transfers/${revealData.transfer_uuid}/confirm-burn`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ burn_token: revealData.burn_token }),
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
            senderPublicKey: revealData.sender_public_key ?? null,
          });
        }

        clearPendingDownload();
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
          maxDownloads: pending.maxDownloads,
          downloadsRemaining: pending.downloadsRemaining,
          watermarkPreview: Boolean(
            revealData.watermark_preview ?? initialWatermarkPreview,
          ),
          requireFenceView: Boolean(
            revealData.require_fence_view ?? initialRequireFenceView,
          ),
          revealedAtIso: new Date().toISOString(),
        });
        return;
      }

      if (!pending.payloadKey) {
        throw new Error("Decryption key material is no longer in memory.");
      }

      setState({
        kind: "decrypting",
        completedChunks: pending.nextChunkIndex,
        totalChunks,
        label: `Downloading & decrypting part ${pending.nextChunkIndex + 1} of ${totalChunks}...`,
        telemetry: pending.telemetryTracker.snapshot({
          paused: controller.isPaused(),
          offline: controller.isOffline(),
        }),
      });

      for (let i = pending.nextChunkIndex; i < totalChunks; i++) {
        const url = revealData.download_urls[i];
        if (!url) {
          throw new Error(`Missing download URL for chunk ${i}.`);
        }

        setState({
          kind: "decrypting",
          completedChunks: i,
          totalChunks,
          label: `Downloading & decrypting part ${i + 1} of ${totalChunks}...`,
          telemetry: pending.telemetryTracker.snapshot({
            paused: controller.isPaused(),
            offline: controller.isOffline(),
          }),
        });

        const encryptedChunk = await fetchChunkWithRetry({
          url,
          chunkIndex: i,
          controller,
          onRetry: (attempt, maxRetries) => {
            pending.telemetryTracker.markRetry();
            setState({
              kind: "decrypting",
              completedChunks: i,
              totalChunks,
              label: `Retrying part ${i + 1} of ${totalChunks} (attempt ${attempt}/${maxRetries})...`,
              telemetry: pending.telemetryTracker.snapshot({
                paused: controller.isPaused(),
                offline: controller.isOffline(),
                retryingChunkIndex: i,
                retryAttempt: attempt,
                maxRetries,
              }),
            });
          },
        });

        let plaintext: Uint8Array<ArrayBuffer>;
        try {
          plaintext = await decryptChunk({
            ciphertext: encryptedChunk,
            payloadKey: pending.payloadKey,
            transferUuid: revealData.transfer_uuid,
            chunkIndex: i,
            isLastChunk: i === totalChunks - 1,
          });
        } finally {
          encryptedChunk.fill(0);
        }

        pending.decryptedParts.push(plaintext);
        pending.nextChunkIndex = i + 1;
        pending.telemetryTracker.recordChunk(plaintext.byteLength, i + 1);

        setState({
          kind: "decrypting",
          completedChunks: i + 1,
          totalChunks,
          label: `Verified part ${i + 1} of ${totalChunks}`,
          telemetry: pending.telemetryTracker.snapshot({
            paused: controller.isPaused(),
            offline: controller.isOffline(),
          }),
        });
      }

      if (pending.shouldConfirmBurn && revealData.burn_token) {
        void fetch(`/api/transfers/${revealData.transfer_uuid}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: revealData.burn_token }),
        }).catch(() => undefined);
      }

      if (metadata.kind === "secret") {
        const completedParts = pending.decryptedParts;
        const combined = await collectDecryptedBytes(
          (async function* () {
            for (let i = 0; i < completedParts.length; i++) {
              yield {
                chunkIndex: i,
                totalChunks,
                isLastChunk: i === completedParts.length - 1,
                plaintext: completedParts[i]!,
              };
            }
          })(),
        );
        clearPendingDownload();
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
            senderPublicKey: revealData.sender_public_key ?? null,
          });
        }
        setState({
          kind: "revealed_secret",
          secretText,
          metadata,
          burnAfterView: revealData.burn_after_view,
          maxDownloads: pending.maxDownloads,
          downloadsRemaining: pending.downloadsRemaining,
          watermarkPreview: Boolean(
            revealData.watermark_preview ?? initialWatermarkPreview,
          ),
          requireFenceView: Boolean(
            revealData.require_fence_view ?? initialRequireFenceView,
          ),
          revealedAtIso: new Date().toISOString(),
        });
      } else {
        if (decryptedChunksRef.current.length > 0) {
          zeroByteBuffers(decryptedChunksRef.current);
        }
        const completedParts = pending.decryptedParts;
        decryptedChunksRef.current = completedParts;
        // Hand off buffer ownership to RevealTransferClient before clearing pending state.
        pending.decryptedParts = [];
        clearPendingDownload();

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
            chunks: completedParts,
          });
          setAttestConfig({
            attestToken: revealData.attest_token ?? null,
            payloadSha256Hex: digestHex,
            alreadySubmitted: Boolean(revealData.attestation_submitted),
            requiredCount: revealData.required_attestation_count ?? 1,
            initialAttestations: revealData.attestations ?? [],
            senderPublicKey: revealData.sender_public_key ?? null,
          });
        }

        setState({
          kind: "revealed_files",
          storage: "ram",
          files,
          chunks: completedParts,
          opfsFile: null,
          tempFilename: null,
          opfsWarning:
            strategy === "ram_with_warning"
              ? "Temporary disk streaming is unavailable in this browser window (for example, Private Browsing). Your file is held safely in memory while this tab stays open."
              : null,
          metadata,
          burnAfterView: revealData.burn_after_view,
          maxDownloads: pending.maxDownloads,
          downloadsRemaining: pending.downloadsRemaining,
          watermarkPreview: Boolean(
            revealData.watermark_preview ?? initialWatermarkPreview,
          ),
          requireFenceView: Boolean(
            revealData.require_fence_view ?? initialRequireFenceView,
          ),
          revealedAtIso: new Date().toISOString(),
        });
      }
    } catch (error) {
      if (error instanceof TransferCancelledError) {
        return;
      }

      if (isLikelyNetworkError(error)) {
        if (downloadControllerRef.current === controller) {
          controller.dispose();
          downloadControllerRef.current = null;
        }
        const detail =
          error instanceof Error
            ? error.message
            : "Your connection dropped while downloading encrypted parts.";
        setState({
          kind: "download_interrupted",
          completedChunks: pending.nextChunkIndex,
          totalChunks,
          message: `${detail} ${pending.nextChunkIndex > 0 ? `${pending.nextChunkIndex} of ${totalChunks} verified parts are still safe in memory.` : "No key material left your browser."}`,
        });
        return;
      }

      clearPendingDownload();
      const message =
        error instanceof Error
          ? error.message
          : "Decryption failed. The key may be invalid or the payload tampered with.";
      setState({ kind: "error", message });
    }
  }

  async function handleRetryRemainingDownload() {
    const pending = pendingDownloadRef.current;
    if (!pending) {
      setState({
        kind: "error",
        message:
          "This download session expired in memory. Re-open your original link to start a fresh download.",
      });
      return;
    }

    if (downloadControllerRef.current) {
      downloadControllerRef.current.cancel();
      downloadControllerRef.current.dispose();
    }
    const controller = new TransferController();
    downloadControllerRef.current = controller;
    await runPendingDownload(pending, controller);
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
    clearStaggeredDownloadTimers();
    state.files.forEach((entry, index) => {
      if (index === 0) {
        handleDownloadEntry(entry);
        return;
      }
      const timerId = window.setTimeout(() => {
        staggeredDownloadTimersRef.current.delete(timerId);
        handleDownloadEntry(entry);
      }, index * 250);
      staggeredDownloadTimersRef.current.add(timerId);
    });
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

  return {
    recipientEmail,
    setRecipientEmail,
    isSendingOtp,
    otpRequested,
    otpNotice,
    otpInput,
    setOtpInput,
    otpError,
    pinInput,
    setPinInput,
    pinError,
    handleRequestOtp,
    handleRevealClick,
    handleRetryRemainingDownload,
    handleDownloadEntry,
    handleDownloadAllEntries,
    handleWipeTempStorage,
  };
}
