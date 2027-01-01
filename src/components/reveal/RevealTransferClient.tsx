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
import { RevealStatusCard } from "@/components/reveal/RevealStatusCard";
import type { RevealViewState } from "@/components/reveal/types";
import { useRevealActions } from "@/components/reveal/useRevealActions";
import { decodeMasterTransferKey, zeroByteBuffers } from "@/lib/crypto";
import {
  consumeFragmentKey,
  forgetFragmentKey,
  scheduleFragmentKeyEviction,
} from "@/lib/security/fragment-key-cache";
import { shouldShowPostDownloadConversionHook } from "@/lib/transfers/conversion-hook";
import {
  probeOpfsAvailability,
  removeOpfsTempFileMainThread,
  sweepStaleOpfsTempFiles,
  wipeOpfsTempFileInWorker,
} from "@/lib/transfers/opfs-stream";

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
  initialRequireFenceView?: boolean;
  isAuthenticated?: boolean;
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
  initialRequireFenceView = false,
  isAuthenticated = false,
}: RevealTransferClientProps) {
  const mtkRef = useRef<Uint8Array | null>(null);
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const opfsAvailableRef = useRef(false);
  const opfsTempFilenameRef = useRef<string | null>(null);

  const [state, setState] = useState<RevealViewState>({ kind: "initializing" });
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
    if (!initialAvailable) {
      mtkRef.current?.fill(0);
      mtkRef.current = null;
      nextState = { kind: "unavailable" };
    } else if (!encodedKey) {
      nextState = { kind: "missing_key" };
    } else {
      try {
        mtkRef.current?.fill(0);
        mtkRef.current = decodeMasterTransferKey(encodedKey);
        if (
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

  const actions = useRevealActions({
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
  });

  const showConversionHook = shouldShowPostDownloadConversionHook({
    isAuthenticated,
    stateKind: state.kind,
  });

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
        recipientEmail={actions.recipientEmail}
        onRecipientEmailChange={actions.setRecipientEmail}
        isSendingOtp={actions.isSendingOtp}
        otpRequested={actions.otpRequested}
        otpNotice={actions.otpNotice}
        onRequestOtp={() => void actions.handleRequestOtp()}
        otpInput={actions.otpInput}
        onOtpInputChange={actions.setOtpInput}
        otpError={actions.otpError}
        pinInput={actions.pinInput}
        onPinInputChange={actions.setPinInput}
        pinError={actions.pinError}
        onReveal={() => void actions.handleRevealClick()}
      />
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
        requireFenceView={state.requireFenceView}
        revealedAtIso={state.revealedAtIso}
        ackConfig={ackConfig}
        attestConfig={attestConfig}
        showConversionHook={showConversionHook}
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
        requireFenceView={state.requireFenceView}
        revealedAtIso={state.revealedAtIso}
        ackConfig={ackConfig}
        attestConfig={attestConfig}
        showConversionHook={showConversionHook}
        onDownloadEntry={actions.handleDownloadEntry}
        onDownloadAll={actions.handleDownloadAllEntries}
        onWipeTempStorage={() => void actions.handleWipeTempStorage()}
      />
    );
  }

  return (
    <RevealStatusCard
      state={state}
      transferId={transferId}
      showConversionHook={showConversionHook}
      onRetryDownload={() => void actions.handleRetryRemainingDownload()}
      onRetryReveal={() => {
        setState(mtkRef.current ? { kind: "ready" } : { kind: "missing_key" });
      }}
    />
  );
}
