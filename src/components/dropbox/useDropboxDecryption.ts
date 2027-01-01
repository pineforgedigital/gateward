"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  type BundleFileEntry,
  combineShares,
  decodeBase64Url,
  decryptChunks,
  decryptMetadata,
  deriveTransferKeys,
  encodeBase64Url,
  extractFileSlices,
  generateIdentityKeyPair,
  type MatterMetadataPayload,
  normalizeTransferFiles,
  rewrapQuorumShareForCeremony,
  type ShamirShare,
  unwrapCeremonyQuorumShare,
  unwrapMtkForMember,
  unwrapMtkForRecipient,
  unwrapQuorumShareForMember,
  zeroByteBuffers,
} from "@/lib/crypto";
import { resolveBundleDownloadFilenames } from "@/lib/dropboxes/rename-pattern";
import type { InboundTransferSummaryItem } from "@/lib/dropboxes/validation";
import type {
  DecryptedDropboxBundle,
  TransferCeremonyState,
} from "@/components/dropbox/types";

interface UseDropboxDecryptionParams {
  userId: string | null;
  keysUnlocked: boolean;
  getPrivateKey: (version?: number) => Uint8Array<ArrayBuffer> | null;
  decryptedMattersById?: Record<string, MatterMetadataPayload>;
  setInboundTransfers: Dispatch<SetStateAction<InboundTransferSummaryItem[]>>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  onCeremonyStarted?: () => void;
}

export function useDropboxDecryption({
  userId,
  keysUnlocked,
  getPrivateKey,
  decryptedMattersById = {},
  setInboundTransfers,
  setErrorMessage,
}: UseDropboxDecryptionParams) {
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const ceremonyKeysRef = useRef<Map<string, Uint8Array<ArrayBuffer>>>(
    new Map(),
  );
  const decryptEpochRef = useRef(0);

  const [decryptingId, setDecryptingId] = useState<string | null>(null);
  const [decryptProgressLabel, setDecryptProgressLabel] = useState<
    string | null
  >(null);
  const [activeCeremonyTransferId, setActiveCeremonyTransferId] = useState<
    string | null
  >(null);
  const [ceremonyBusyKey, setCeremonyBusyKey] = useState<string | null>(null);
  const [ceremoniesByTransfer, setCeremoniesByTransfer] = useState<
    Record<string, TransferCeremonyState>
  >({});
  const [decryptedBundle, setDecryptedBundle] =
    useState<DecryptedDropboxBundle | null>(null);
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );
  const [autoRenameEnabled, setAutoRenameEnabled] = useState(true);
  const [customRenamePattern, setCustomRenamePattern] = useState<string | null>(
    null,
  );

  useEffect(() => {
    const activeDownloadUrls = activeDownloadUrlsRef.current;
    const ceremonyKeys = ceremonyKeysRef.current;
    const clearRamBuffers = () => {
      for (const url of activeDownloadUrls) {
        URL.revokeObjectURL(url);
      }
      activeDownloadUrls.clear();
      if (decryptedChunksRef.current.length > 0) {
        zeroByteBuffers(decryptedChunksRef.current);
        decryptedChunksRef.current = [];
      }
      for (const buf of ceremonyKeys.values()) {
        buf.fill(0);
      }
      ceremonyKeys.clear();
    };

    window.addEventListener("pagehide", clearRamBuffers);
    return () => {
      decryptEpochRef.current += 1;
      window.removeEventListener("pagehide", clearRamBuffers);
      clearRamBuffers();
    };
  }, []);

  useEffect(() => {
    if (keysUnlocked) return;
    decryptEpochRef.current += 1;
    if (decryptedChunksRef.current.length > 0) {
      zeroByteBuffers(decryptedChunksRef.current);
      decryptedChunksRef.current = [];
    }
    for (const buf of ceremonyKeysRef.current.values()) {
      buf.fill(0);
    }
    ceremonyKeysRef.current.clear();
    setDecryptedBundle(null);
    setPreviewEntry(null);
  }, [keysUnlocked]);

  const wipeDecryptedRam = useCallback(() => {
    if (decryptedChunksRef.current.length > 0) {
      zeroByteBuffers(decryptedChunksRef.current);
      decryptedChunksRef.current = [];
    }
    setPreviewEntry(null);
    setDecryptedBundle(null);
    setCustomRenamePattern(null);
    setAutoRenameEnabled(true);
  }, []);

  const configuredRenamePattern =
    decryptedBundle?.checklistSlotRenamePattern ??
    decryptedBundle?.dropboxRenamePattern ??
    null;
  const activeRenamePattern =
    customRenamePattern !== null
      ? customRenamePattern
      : configuredRenamePattern;

  const resolvedDownloadNames = decryptedBundle
    ? autoRenameEnabled && activeRenamePattern
      ? resolveBundleDownloadFilenames(decryptedBundle.files, {
          pattern: activeRenamePattern,
          matterLabel: decryptedBundle.matterId
            ? decryptedMattersById[decryptedBundle.matterId]?.title ?? null
            : null,
          slotKey: decryptedBundle.checklistSlotKey ?? null,
          slotLabel: decryptedBundle.checklistSlotLabel ?? null,
          dropboxTitle: decryptedBundle.dropboxTitle ?? null,
          submittedAtIso: decryptedBundle.submittedAtIso ?? null,
        })
      : decryptedBundle.files.map((entry) => entry.name)
    : [];

  function handleDownloadEntry(entry: BundleFileEntry, explicitIndex?: number) {
    if (!decryptedBundle) return;
    const entryIndex =
      explicitIndex !== undefined
        ? explicitIndex
        : decryptedBundle.files.indexOf(entry);
    const downloadName =
      (entryIndex >= 0 ? resolvedDownloadNames[entryIndex] : undefined) ??
      entry.name;

    const slices = extractFileSlices(
      decryptedBundle.chunks,
      entry.byteOffset,
      entry.byteLength,
    );
    const blob = new Blob(slices, {
      type: entry.mimeType || "application/octet-stream",
    });
    const objectUrl = URL.createObjectURL(blob);
    activeDownloadUrlsRef.current.add(objectUrl);

    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = downloadName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      activeDownloadUrlsRef.current.delete(objectUrl);
    }, 10_000);
  }

  function handleDownloadAllEntries() {
    if (!decryptedBundle) return;
    for (let i = 0; i < decryptedBundle.files.length; i++) {
      handleDownloadEntry(decryptedBundle.files[i]!, i);
    }
  }

  async function handleLoadCeremonies(transferId: string) {
    setActiveCeremonyTransferId(transferId);
    setErrorMessage(null);
    setCeremoniesByTransfer((prev) => ({
      ...prev,
      [transferId]: {
        loading: true,
        error: null,
        myEnvelope: prev[transferId]?.myEnvelope ?? null,
        ceremonies: prev[transferId]?.ceremonies ?? [],
      },
    }));

    try {
      const res = await fetch(
        `/api/transfers/${transferId}/quorum/ceremonies`,
        { cache: "no-store" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        my_envelope?: TransferCeremonyState["myEnvelope"];
        ceremonies?: TransferCeremonyState["ceremonies"];
      } | null;

      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to load team approvals.");
      }

      setCeremoniesByTransfer((prev) => ({
        ...prev,
        [transferId]: {
          loading: false,
          error: null,
          myEnvelope: data?.my_envelope ?? null,
          ceremonies: data?.ceremonies ?? [],
        },
      }));
    } catch (err) {
      setCeremoniesByTransfer((prev) => ({
        ...prev,
        [transferId]: {
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : "Failed to load team approvals.",
          myEnvelope: prev[transferId]?.myEnvelope ?? null,
          ceremonies: prev[transferId]?.ceremonies ?? [],
        },
      }));
    }
  }

  async function handleStartCeremony(transferId: string) {
    setCeremonyBusyKey(`start-${transferId}`);
    setErrorMessage(null);
    let ephemeralPriv: Uint8Array<ArrayBuffer> | null = null;
    try {
      const kp = await generateIdentityKeyPair();
      ephemeralPriv = kp.privateKeyPkcs8;
      const res = await fetch(
        `/api/transfers/${transferId}/quorum/ceremonies`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ceremony_public_key: encodeBase64Url(kp.publicKey),
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        ceremony?: { id: string };
      } | null;
      if (!res.ok || !data?.ceremony?.id) {
        throw new Error(data?.error ?? "Failed to start team unlock request.");
      }
      ceremonyKeysRef.current.set(data.ceremony.id, kp.privateKeyPkcs8);
      ephemeralPriv = null;
      await handleLoadCeremonies(transferId);
    } catch (err) {
      if (ephemeralPriv) ephemeralPriv.fill(0);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to start team unlock request.",
      );
    } finally {
      setCeremonyBusyKey(null);
    }
  }

  async function handleApproveCeremony(
    transferId: string,
    ceremonyId: string,
    ceremonyPublicKeyB64: string,
  ) {
    const myEnv = ceremoniesByTransfer[transferId]?.myEnvelope;
    const basePriv =
      getPrivateKey(myEnv?.recipient_key_version) ?? getPrivateKey();
    if (!basePriv || !userId || !myEnv) {
      setErrorMessage("Unlock your account keys above first.");
      return;
    }

    setCeremonyBusyKey(`approve-${ceremonyId}`);
    setErrorMessage(null);
    let unwrappedShare: ShamirShare | null = null;
    try {
      unwrappedShare = await unwrapQuorumShareForMember(
        decodeBase64Url(myEnv.wrapped_share),
        decodeBase64Url(myEnv.ephemeral_public_key),
        basePriv,
        transferId,
        userId,
        myEnv.share_index,
      );
      const rewrapped = await rewrapQuorumShareForCeremony(
        unwrappedShare,
        decodeBase64Url(ceremonyPublicKeyB64),
        transferId,
        ceremonyId,
        userId,
      );
      const res = await fetch(
        `/api/transfers/${transferId}/quorum/ceremonies/${ceremonyId}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ephemeral_public_key: encodeBase64Url(rewrapped.ephemeralPublicKey),
            rewrapped_share: encodeBase64Url(rewrapped.rewrappedShare),
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to approve unlock request.");
      }
      await handleLoadCeremonies(transferId);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to approve unlock request.",
      );
    } finally {
      if (unwrappedShare) {
        unwrappedShare.data.fill(0);
      }
      setCeremonyBusyKey(null);
    }
  }

  async function handleFinalizeCeremony(
    item: InboundTransferSummaryItem,
    ceremonyId: string,
  ) {
    const ceremonyPrivKey = ceremonyKeysRef.current.get(ceremonyId);
    const myEnv = ceremoniesByTransfer[item.id]?.myEnvelope;
    const basePriv =
      getPrivateKey(myEnv?.recipient_key_version) ?? getPrivateKey();
    if (!ceremonyPrivKey || !basePriv || !userId) {
      setErrorMessage(
        "Unlock session key is missing from memory or account keys are locked.",
      );
      return;
    }

    wipeDecryptedRam();
    setCeremonyBusyKey(`finalize-${ceremonyId}`);
    setDecryptingId(item.id);
    setDecryptProgressLabel("Combining team approvals & unlocking...");
    setErrorMessage(null);

    const collectedShares: ShamirShare[] = [];
    let mtk: Uint8Array<ArrayBuffer> | null = null;
    try {
      const res = await fetch(
        `/api/transfers/${item.id}/quorum/ceremonies/${ceremonyId}/finalize`,
        { method: "POST" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        transfer_uuid?: string;
        encrypted_metadata?: string;
        initiator_envelope?: {
          ephemeral_public_key: string;
          wrapped_share: string;
          share_index: number;
          recipient_key_version: number;
        };
        approvals?: {
          approver_user_id: string;
          share_index: number;
          ephemeral_public_key: string;
          rewrapped_share: string;
        }[];
        download_urls?: string[];
      } | null;

      if (
        !res.ok ||
        !data?.transfer_uuid ||
        !data.encrypted_metadata ||
        !data.initiator_envelope ||
        !Array.isArray(data.approvals) ||
        !Array.isArray(data.download_urls)
      ) {
        throw new Error(
          data?.error ??
            `Failed to complete team approval unlock (HTTP ${res.status}).`,
        );
      }

      const initiatorPriv =
        getPrivateKey(data.initiator_envelope.recipient_key_version) ?? basePriv;
      const initiatorShare = await unwrapQuorumShareForMember(
        decodeBase64Url(data.initiator_envelope.wrapped_share),
        decodeBase64Url(data.initiator_envelope.ephemeral_public_key),
        initiatorPriv,
        data.transfer_uuid,
        userId,
        data.initiator_envelope.share_index,
      );
      collectedShares.push(initiatorShare);

      for (const approval of data.approvals) {
        const peerShare = await unwrapCeremonyQuorumShare(
          decodeBase64Url(approval.rewrapped_share),
          decodeBase64Url(approval.ephemeral_public_key),
          ceremonyPrivKey,
          data.transfer_uuid,
          ceremonyId,
          approval.approver_user_id,
        );
        collectedShares.push(peerShare);
      }

      mtk = combineShares(collectedShares);
      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        data.transfer_uuid,
      );
      const metadata = await decryptMetadata(
        decodeBase64Url(data.encrypted_metadata),
        metadataKey,
        data.transfer_uuid,
      );

      const ceremonyEpoch = decryptEpochRef.current;
      const urls = data.download_urls;
      const transferUuid = data.transfer_uuid;
      async function* fetchQuorumChunks(): AsyncGenerator<Uint8Array> {
        for (let i = 0; i < urls.length; i++) {
          const url = urls[i];
          if (!url) throw new Error(`Missing download URL for chunk ${i}.`);
          setDecryptProgressLabel(
            `Downloading & unlocking part ${i + 1} of ${urls.length}...`,
          );
          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Part ${i + 1} download failed (HTTP ${chunkRes.status}).`,
            );
          }
          yield new Uint8Array(await chunkRes.arrayBuffer());
        }
      }

      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of decryptChunks(fetchQuorumChunks(), {
        payloadKey,
        transferUuid,
        expectedChunkCount: metadata.chunkCount,
      })) {
        parts.push(part.plaintext);
      }

      const files = normalizeTransferFiles(
        metadata,
        `inbound-${item.id.slice(0, 8)}`,
      );
      if (decryptEpochRef.current !== ceremonyEpoch) {
        zeroByteBuffers(parts);
        ceremonyPrivKey.fill(0);
        return;
      }
      decryptedChunksRef.current = parts;

      ceremonyPrivKey.fill(0);
      ceremonyKeysRef.current.delete(ceremonyId);
      setActiveCeremonyTransferId(null);

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === item.id
            ? {
                ...t,
                downloadCount: t.downloadCount + 1,
                liveStatus: "viewed",
              }
            : t,
        ),
      );
      setDecryptedBundle({
        transferId: item.id,
        files,
        totalSizeBytes: metadata.originalSizeBytes,
        chunks: parts,
        matterId: item.matterId ?? null,
        dropboxTitle: item.dropboxTitle ?? null,
        dropboxRenamePattern: item.dropboxRenamePattern ?? null,
        checklistSlotKey: item.checklistSlotKey ?? null,
        checklistSlotLabel: item.checklistSlotLabel ?? null,
        checklistSlotRenamePattern: item.checklistSlotRenamePattern ?? null,
        submittedAtIso: item.createdAt,
        ...(metadata.intakeResponses && metadata.intakeResponses.length > 0
          ? { intakeResponses: metadata.intakeResponses }
          : {}),
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to complete team approval unlock.",
      );
    } finally {
      for (const s of collectedShares) {
        s.data.fill(0);
      }
      if (mtk) {
        mtk.fill(0);
      }
      setCeremonyBusyKey(null);
      setDecryptingId(null);
      setDecryptProgressLabel(null);
    }
  }

  async function handleDecryptSubmission(item: InboundTransferSummaryItem) {
    const privKey = getPrivateKey();
    if (!privKey) {
      setErrorMessage("Unlock your account keys above first.");
      return;
    }

    wipeDecryptedRam();
    setDecryptingId(item.id);
    setDecryptProgressLabel("Fetching encrypted upload...");
    setErrorMessage(null);

    let mtk: Uint8Array | null = null;
    try {
      const startEpoch = decryptEpochRef.current;
      const res = await fetch(`/api/transfers/${item.id}/decrypt-inbound`, {
        method: "POST",
      });

      if (res.status === 410) {
        setInboundTransfers((prev) =>
          prev.map((t) =>
            t.id === item.id
              ? { ...t, status: "expired", liveStatus: "expired" }
              : t,
          ),
        );
        throw new Error("This upload has expired or been deleted.");
      }

      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? `Failed to fetch submission (HTTP ${res.status}).`,
        );
      }

      const data = (await res.json()) as {
        transfer_uuid: string;
        wrap_mode?: "member" | "recipient";
        envelope_user_id?: string | null;
        recipient_key_version?: number;
        encrypted_metadata: string;
        ephemeral_public_key: string;
        wrapped_mtk: string;
        chunk_count: number;
        download_urls: string[];
      };

      const decryptKey = getPrivateKey(data.recipient_key_version) ?? privKey;
      mtk =
        data.wrap_mode === "member" && data.envelope_user_id
          ? await unwrapMtkForMember(
              decodeBase64Url(data.wrapped_mtk),
              decodeBase64Url(data.ephemeral_public_key),
              decryptKey,
              data.transfer_uuid,
              data.envelope_user_id,
            )
          : await unwrapMtkForRecipient(
              decodeBase64Url(data.wrapped_mtk),
              decodeBase64Url(data.ephemeral_public_key),
              decryptKey,
              data.transfer_uuid,
            );

      const { metadataKey, payloadKey } = await deriveTransferKeys(
        mtk,
        data.transfer_uuid,
      );

      const metadata = await decryptMetadata(
        decodeBase64Url(data.encrypted_metadata),
        metadataKey,
        data.transfer_uuid,
      );

      async function* fetchEncryptedChunks(): AsyncGenerator<Uint8Array> {
        for (let i = 0; i < data.download_urls.length; i++) {
          const url = data.download_urls[i];
          if (!url) {
            throw new Error(`Missing download URL for part ${i}.`);
          }
          setDecryptProgressLabel(
            `Downloading & unlocking part ${i + 1} of ${data.download_urls.length}...`,
          );
          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Part ${i + 1} download failed (HTTP ${chunkRes.status}).`,
            );
          }
          yield new Uint8Array(await chunkRes.arrayBuffer());
        }
      }

      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of decryptChunks(fetchEncryptedChunks(), {
        payloadKey,
        transferUuid: data.transfer_uuid,
        expectedChunkCount: metadata.chunkCount,
      })) {
        parts.push(part.plaintext);
      }

      const files = normalizeTransferFiles(
        metadata,
        `inbound-${item.id.slice(0, 8)}`,
      );
      if (decryptEpochRef.current !== startEpoch) {
        zeroByteBuffers(parts);
        return;
      }
      decryptedChunksRef.current = parts;

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === item.id
            ? {
                ...t,
                downloadCount: t.downloadCount + 1,
                liveStatus: "viewed",
              }
            : t,
        ),
      );
      setDecryptedBundle({
        transferId: item.id,
        files,
        totalSizeBytes: metadata.originalSizeBytes,
        chunks: parts,
        matterId: item.matterId ?? null,
        dropboxTitle: item.dropboxTitle ?? null,
        dropboxRenamePattern: item.dropboxRenamePattern ?? null,
        checklistSlotKey: item.checklistSlotKey ?? null,
        checklistSlotLabel: item.checklistSlotLabel ?? null,
        checklistSlotRenamePattern: item.checklistSlotRenamePattern ?? null,
        submittedAtIso: item.createdAt,
        ...(metadata.intakeResponses && metadata.intakeResponses.length > 0
          ? { intakeResponses: metadata.intakeResponses }
          : {}),
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to unlock submission.",
      );
    } finally {
      if (mtk) {
        mtk.fill(0);
      }
      setDecryptingId(null);
      setDecryptProgressLabel(null);
    }
  }

  return {
    ceremonyKeysRef,
    decryptingId,
    decryptProgressLabel,
    activeCeremonyTransferId,
    ceremonyBusyKey,
    ceremoniesByTransfer,
    decryptedBundle,
    previewEntry,
    setPreviewEntry,
    autoRenameEnabled,
    setAutoRenameEnabled,
    activeRenamePattern,
    setCustomRenamePattern,
    resolvedDownloadNames,
    wipeDecryptedRam,
    handleDownloadEntry,
    handleDownloadAllEntries,
    handleLoadCeremonies,
    handleStartCeremony,
    handleApproveCeremony,
    handleFinalizeCeremony,
    handleDecryptSubmission,
  };
}
