"use client";

import { type Dispatch, type MutableRefObject, type SetStateAction, useState } from "react";
import { type RevealAckConfig } from "@/components/reveal/RevealAckCard";
import { type RevealAttestationConfig } from "@/components/reveal/RevealAttestationCard";
import type { RevealApiResponse, RevealViewState } from "@/components/reveal/types";
import {
  type BundleFileEntry,
  collectDecryptedBytes,
  computeBundleAttestationSha256Hex,
  computeBytesSha256Hex,
  decodeBase64Url,
  decryptChunks,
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
  resolveDownloadStrategy,
  streamDecryptToOpfs,
  wipeOpfsTempFileInWorker,
} from "@/lib/transfers/opfs-stream";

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
            senderPublicKey: revealData.sender_public_key ?? null,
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
          requireFenceView: Boolean(
            revealData.require_fence_view ?? initialRequireFenceView,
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
            senderPublicKey: revealData.sender_public_key ?? null,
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
          requireFenceView: Boolean(
            revealData.require_fence_view ?? initialRequireFenceView,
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
            senderPublicKey: revealData.sender_public_key ?? null,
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
          requireFenceView: Boolean(
            revealData.require_fence_view ?? initialRequireFenceView,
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
    handleDownloadEntry,
    handleDownloadAllEntries,
    handleWipeTempStorage,
  };
}
