"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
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
  type IntakeResponseEntry,
  MAX_INTAKE_FIELDS,
  normalizeTransferFiles,
  rewrapQuorumShareForCeremony,
  type ShamirShare,
  unwrapCeremonyQuorumShare,
  unwrapMtkForMember,
  unwrapMtkForRecipient,
  unwrapQuorumShareForMember,
  zeroByteBuffers,
} from "@/lib/crypto";
import type {
  DropboxIntakeField,
  DropboxSummaryItem,
  InboundTransferSummaryItem,
} from "@/lib/dropboxes/validation";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import type { ActiveOrgOption } from "@/lib/orgs/validation";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";

const SIZE_OPTIONS = [
  { label: "50 MiB", bytes: 50 * 1024 * 1024 },
  { label: "100 MiB (Free Max)", bytes: 100 * 1024 * 1024 },
  { label: "512 MiB", bytes: 512 * 1024 * 1024 },
  { label: "2 GiB", bytes: 2 * 1024 * 1024 * 1024 },
  { label: "5 GiB (Pro Max)", bytes: 5 * 1024 * 1024 * 1024 },
] as const;

const TTL_OPTIONS = [
  { label: "24 hours", seconds: 86400 },
  { label: "3 days", seconds: 259200 },
  { label: "7 days (Max)", seconds: 604800 },
] as const;

interface DropboxesConsoleProps {
  initialDropboxes: DropboxSummaryItem[];
  initialInboundTransfers: InboundTransferSummaryItem[];
  activeOrganizations?: ActiveOrgOption[];
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  initialNowMs: number;
  planTier?: PlanTier;
}

export function DropboxesConsole({
  initialDropboxes,
  initialInboundTransfers,
  activeOrganizations = [],
  accountKeys,
  initialNowMs,
  planTier = "free",
}: DropboxesConsoleProps) {
  const [scopeOrgId, setScopeOrgId] = useState<string>("");
  const selectedOrg =
    activeOrganizations.find((org) => org.id === scopeOrgId) ?? null;
  const effectivePlanTier: PlanTier = selectedOrg
    ? selectedOrg.ownerPlanTier
    : planTier;
  const limits = getPlanLimits(effectivePlanTier);
  const {
    userId,
    isUnlocked: keysUnlocked,
    getPrivateKey,
    unlockWithPassword,
    lockKeys,
  } = useVaultKey();

  const [dropboxes, setDropboxes] =
    useState<DropboxSummaryItem[]>(initialDropboxes);
  const [inboundTransfers, setInboundTransfers] = useState<
    InboundTransferSummaryItem[]
  >(initialInboundTransfers);
  const [nowMs, setNowMs] = useState(initialNowMs);

  // Create dropbox form state
  const [title, setTitle] = useState("");
  const [maxSizeBytes, setMaxSizeBytes] = useState<number>(
    planTier === "free" ? 100 * 1024 * 1024 : 512 * 1024 * 1024,
  );
  const [maxSubmissions, setMaxSubmissions] = useState<number>(10);
  const [quorumThreshold, setQuorumThreshold] = useState<number | null>(null);
  const [ttlSeconds, setTtlSeconds] = useState<number>(
    planTier === "free" ? 86400 : 604800,
  );
  const [intakeDrafts, setIntakeDrafts] = useState<
    Array<{ label: string; kind: "text" | "textarea"; required: boolean }>
  >([]);
  const [isCreating, setIsCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);

  // Key unlock & decryption state
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const ceremonyKeysRef = useRef<Map<string, Uint8Array<ArrayBuffer>>>(
    new Map(),
  );
  const [unlockPassword, setUnlockPassword] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [decryptingId, setDecryptingId] = useState<string | null>(null);
  const [decryptProgressLabel, setDecryptProgressLabel] = useState<
    string | null
  >(null);
  const [activeCeremonyTransferId, setActiveCeremonyTransferId] = useState<
    string | null
  >(null);
  const [ceremonyBusyKey, setCeremonyBusyKey] = useState<string | null>(null);
  const [ceremoniesByTransfer, setCeremoniesByTransfer] = useState<
    Record<
      string,
      {
        loading: boolean;
        error: string | null;
        myEnvelope: {
          ephemeral_public_key: string;
          wrapped_share: string;
          share_index: number;
          recipient_key_version: number;
        } | null;
        ceremonies: {
          id: string;
          initiator_user_id: string;
          initiator_email: string;
          ceremony_public_key: string;
          required_shares: number;
          valid_total_shares: number;
          approvals: {
            approver_user_id: string;
            approver_email: string;
            share_index: number;
            created_at: string;
          }[];
          expires_at: string;
        }[];
      }
    >
  >({});
  const [decryptedBundle, setDecryptedBundle] = useState<{
    transferId: string;
    files: BundleFileEntry[];
    totalSizeBytes: number;
    chunks: Uint8Array<ArrayBuffer>[];
    intakeResponses?: IntakeResponseEntry[];
  } | null>(null);
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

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
      window.clearInterval(timer);
      window.removeEventListener("pagehide", clearRamBuffers);
      clearRamBuffers();
    };
  }, []);

  useEffect(() => {
    if (!keysUnlocked) {
      if (decryptedChunksRef.current.length > 0) {
        zeroByteBuffers(decryptedChunksRef.current);
        decryptedChunksRef.current = [];
      }
      for (const buf of ceremonyKeysRef.current.values()) {
        buf.fill(0);
      }
      ceremonyKeysRef.current.clear();
    }
  }, [keysUnlocked]);

  async function handleCreateDropbox(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!title.trim() || isCreating) return;

    setIsCreating(true);
    setErrorMessage(null);
    setUpgradeNotice(null);
    try {
      const seenKeys = new Set<string>();
      const intakeSchemaPayload: DropboxIntakeField[] = intakeDrafts
        .map((draft, idx) => {
          const label = draft.label.trim();
          const slug = label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "")
            .slice(0, 32);
          let key = slug || `field_${idx + 1}`;
          if (seenKeys.has(key)) {
            key = `${key.slice(0, 34)}_${idx + 1}`;
          }
          seenKeys.add(key);
          return {
            key,
            label,
            kind: draft.kind,
            required: draft.required,
          };
        })
        .filter((f) => f.label.length > 0);

      const res = await fetch("/api/dropboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          organization_id: scopeOrgId || null,
          ...(scopeOrgId && quorumThreshold !== null
            ? { quorum_threshold: quorumThreshold }
            : {}),
          max_size_bytes: maxSizeBytes,
          max_submissions: maxSubmissions,
          ttl_seconds: ttlSeconds,
          ...(intakeSchemaPayload.length > 0
            ? { intake_schema: intakeSchemaPayload }
            : {}),
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        dropbox?: DropboxSummaryItem;
      } | null;

      if (res.status === 403 && payload?.error === "PLAN_UPGRADE_REQUIRED") {
        setUpgradeNotice(
          payload.message ?? "Upgrade your Gateward plan for additional dropbox capacity.",
        );
        return;
      }

      if (!res.ok || !payload?.dropbox) {
        throw new Error(payload?.error ?? "Failed to create dropbox.");
      }

      setDropboxes((prev) => [payload.dropbox!, ...prev]);
      setTitle("");
      setQuorumThreshold(null);
      setIntakeDrafts([]);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to create dropbox.",
      );
    } finally {
      setIsCreating(false);
    }
  }

  async function handleCopyDropboxLink(dropboxId: string) {
    const link = `${window.location.origin}/u/${dropboxId}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(dropboxId);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setErrorMessage(`Copy manually: ${link}`);
    }
  }

  async function handleCloseDropbox(dropboxId: string) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/dropboxes/${dropboxId}/close`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to close dropbox.");
      }

      setDropboxes((prev) =>
        prev.map((d) =>
          d.id === dropboxId
            ? { ...d, status: "closed", liveStatus: "closed" }
            : d,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to close dropbox.",
      );
    }
  }

  async function handleUnlockPrivateKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!accountKeys?.kdfSalt || !unlockPassword) return;

    setIsUnlocking(true);
    setErrorMessage(null);
    try {
      await unlockWithPassword({
        password: unlockPassword,
        kdfSaltB64: accountKeys.kdfSalt,
        encryptedPrivateKeyB64: accountKeys.encryptedPrivateKey,
      });
      setUnlockPassword("");
    } catch {
      setErrorMessage(
        "Could not unlock your private key. Check your account password.",
      );
    } finally {
      setIsUnlocking(false);
    }
  }

  function wipeDecryptedRam() {
    if (decryptedChunksRef.current.length > 0) {
      zeroByteBuffers(decryptedChunksRef.current);
      decryptedChunksRef.current = [];
    }
    setPreviewEntry(null);
    setDecryptedBundle(null);
  }

  function handleLockKeys() {
    wipeDecryptedRam();
    lockKeys();
  }

  function handleDownloadEntry(entry: BundleFileEntry) {
    if (!decryptedBundle) return;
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
    if (!decryptedBundle) return;
    for (const entry of decryptedBundle.files) {
      handleDownloadEntry(entry);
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
        my_envelope?: {
          ephemeral_public_key: string;
          wrapped_share: string;
          share_index: number;
          recipient_key_version: number;
        };
        ceremonies?: {
          id: string;
          initiator_user_id: string;
          initiator_email: string;
          ceremony_public_key: string;
          required_shares: number;
          valid_total_shares: number;
          approvals: {
            approver_user_id: string;
            approver_email: string;
            share_index: number;
            created_at: string;
          }[];
          expires_at: string;
        }[];
      } | null;

      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to load quorum ceremonies.");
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
              : "Failed to load quorum ceremonies.",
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
        throw new Error(data?.error ?? "Failed to initiate quorum ceremony.");
      }
      ceremonyKeysRef.current.set(data.ceremony.id, kp.privateKeyPkcs8);
      ephemeralPriv = null;
      await handleLoadCeremonies(transferId);
    } catch (err) {
      if (ephemeralPriv) ephemeralPriv.fill(0);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to initiate quorum ceremony.",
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
    const basePriv = getPrivateKey(myEnv?.recipient_key_version) ?? getPrivateKey();
    if (!basePriv || !userId || !myEnv) {
      setErrorMessage("Unlock your identity private key above first.");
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
        throw new Error(data?.error ?? "Failed to approve quorum ceremony.");
      }
      await handleLoadCeremonies(transferId);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to approve quorum ceremony.",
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
    const basePriv = getPrivateKey(myEnv?.recipient_key_version) ?? getPrivateKey();
    if (!ceremonyPrivKey || !basePriv || !userId) {
      setErrorMessage(
        "Ceremony ephemeral key is missing from RAM or vault is locked.",
      );
      return;
    }

    wipeDecryptedRam();
    setCeremonyBusyKey(`finalize-${ceremonyId}`);
    setDecryptingId(item.id);
    setDecryptProgressLabel("Finalizing quorum threshold & gathering shares...");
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
          data?.error ?? `Failed to finalize quorum ceremony (HTTP ${res.status}).`,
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

      const urls = data.download_urls;
      const transferUuid = data.transfer_uuid;
      async function* fetchQuorumChunks(): AsyncGenerator<Uint8Array> {
        for (let i = 0; i < urls.length; i++) {
          const url = urls[i];
          if (!url) throw new Error(`Missing download URL for chunk ${i}.`);
          setDecryptProgressLabel(
            `Downloading & decrypting chunk ${i + 1} of ${urls.length}...`,
          );
          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Chunk ${i + 1} download failed (HTTP ${chunkRes.status}).`,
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
        ...(metadata.intakeResponses && metadata.intakeResponses.length > 0
          ? { intakeResponses: metadata.intakeResponses }
          : {}),
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to finalize quorum ceremony.",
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
      setErrorMessage("Unlock your identity private key above first.");
      return;
    }

    wipeDecryptedRam();
    setDecryptingId(item.id);
    setDecryptProgressLabel("Requesting encrypted inbound payload...");
    setErrorMessage(null);

    let mtk: Uint8Array | null = null;
    try {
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
        throw new Error("This inbound submission has expired or been burned.");
      }

      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? `Failed to fetch inbound transfer (HTTP ${res.status}).`,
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
            throw new Error(`Missing download URL for chunk ${i}.`);
          }
          setDecryptProgressLabel(
            `Downloading & decrypting chunk ${i + 1} of ${data.download_urls.length}...`,
          );
          const chunkRes = await fetch(url);
          if (!chunkRes.ok) {
            throw new Error(
              `Chunk ${i + 1} download failed (HTTP ${chunkRes.status}).`,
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
        ...(metadata.intakeResponses && metadata.intakeResponses.length > 0
          ? { intakeResponses: metadata.intakeResponses }
          : {}),
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to decrypt inbound submission.",
      );
    } finally {
      if (mtk) {
        mtk.fill(0);
      }
      setDecryptingId(null);
      setDecryptProgressLabel(null);
    }
  }

  async function handleBurnSubmission(transferId: string) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/transfers/${transferId}/burn`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to burn submission.");
      }

      setInboundTransfers((prev) =>
        prev.map((t) =>
          t.id === transferId
            ? {
                ...t,
                status: "burned",
                liveStatus: "burned",
                storagePurgedAt: new Date().toISOString(),
              }
            : t,
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to burn submission.",
      );
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-border bg-surface p-6">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Request a File
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          Create Inbound Encrypted Dropbox
        </h1>
        <p className="mt-1 text-xs text-zinc-400">
          Share a <span className="font-mono">/u/[id]</span> link so clients
          can upload files encrypted directly to your X25519 public key without
          creating an account.
        </p>

        <form
          onSubmit={handleCreateDropbox}
          className="mt-5 grid gap-4 border-t border-border pt-5 sm:grid-cols-4"
        >
          <div className="sm:col-span-2">
            <label
              htmlFor="dropbox-title"
              className="block font-mono text-xs text-muted uppercase"
            >
              Neutral Title (shown to uploader)
            </label>
            <input
              id="dropbox-title"
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Q4 Tax Documents"
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />
          </div>

          {activeOrganizations.length > 0 && (
            <div className="sm:col-span-2">
              <label
                htmlFor="dropbox-scope"
                className="block font-mono text-xs text-muted uppercase"
              >
                Ownership &amp; Key Scope
              </label>
              <select
                id="dropbox-scope"
                value={scopeOrgId}
                onChange={(e) => {
                  setScopeOrgId(e.target.value);
                  setQuorumThreshold(null);
                }}
                className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
              >
                <option value="">Personal Dropbox (Your X25519 key only)</option>
                {activeOrganizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    Team: {org.name} ({org.activeMemberCount} active{" "}
                    {org.activeMemberCount === 1 ? "key" : "keys"})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="dropbox-size"
              className="block font-mono text-xs text-muted uppercase"
            >
              Max File Size
            </label>
            <select
              id="dropbox-size"
              value={maxSizeBytes}
              onChange={(e) => setMaxSizeBytes(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            >
              {SIZE_OPTIONS.map((opt) => {
                const lockedByPlan = opt.bytes > limits.maxTransferSizeBytes;
                return (
                  <option
                    key={opt.bytes}
                    value={opt.bytes}
                    disabled={lockedByPlan}
                  >
                    {opt.label}
                    {lockedByPlan ? " — Pro/Team" : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label
              htmlFor="dropbox-ttl"
              className="block font-mono text-xs text-muted uppercase"
            >
              Link Expiration
            </label>
            <select
              id="dropbox-ttl"
              value={ttlSeconds}
              onChange={(e) => setTtlSeconds(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            >
              {TTL_OPTIONS.map((opt) => {
                const lockedByPlan = opt.seconds > limits.maxTtlSeconds;
                return (
                  <option
                    key={opt.seconds}
                    value={opt.seconds}
                    disabled={lockedByPlan}
                  >
                    {opt.label}
                    {lockedByPlan ? " — Pro/Team" : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label
              htmlFor="dropbox-max-subs"
              className="block font-mono text-xs text-muted uppercase"
            >
              Max Submissions
            </label>
            <input
              id="dropbox-max-subs"
              type="number"
              min={1}
              max={100}
              value={maxSubmissions}
              onChange={(e) => setMaxSubmissions(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 font-mono text-sm text-zinc-100 focus:border-accent focus:outline-none"
            />
          </div>

          {selectedOrg && selectedOrg.activeMemberCount >= 2 && (
            <div className="sm:col-span-2">
              <label
                htmlFor="dropbox-quorum"
                className="block font-mono text-xs text-muted uppercase"
              >
                Quorum Threshold (Shamir M-of-N)
              </label>
              <select
                id="dropbox-quorum"
                value={quorumThreshold ?? ""}
                onChange={(e) =>
                  setQuorumThreshold(
                    e.target.value ? Number(e.target.value) : null,
                  )
                }
                className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
              >
                <option value="">
                  None (Any 1 active member can decrypt)
                </option>
                {Array.from(
                  { length: Math.min(10, selectedOrg.activeMemberCount) - 1 },
                  (_, i) => i + 2,
                ).map((m) => (
                  <option key={m} value={m}>
                    {m}-of-{selectedOrg.activeMemberCount} Quorum Required
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="sm:col-span-4 space-y-2 rounded-md border border-border bg-canvas p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs text-muted uppercase">
                Structured Intake Prompts (Optional · Zero-Knowledge · Max{" "}
                {MAX_INTAKE_FIELDS})
              </span>
              <button
                type="button"
                disabled={intakeDrafts.length >= MAX_INTAKE_FIELDS}
                onClick={() =>
                  setIntakeDrafts((prev) => [
                    ...prev,
                    { label: "", kind: "text", required: false },
                  ])
                }
                className="rounded border border-border bg-elevated px-2.5 py-1 font-mono text-[11px] text-zinc-200 hover:border-accent/60 hover:text-accent disabled:opacity-40"
              >
                + Add Field
              </button>
            </div>
            {intakeDrafts.map((draft, idx) => (
              <div
                key={`intake-draft-${idx}`}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  maxLength={100}
                  value={draft.label}
                  onChange={(e) =>
                    setIntakeDrafts((prev) =>
                      prev.map((d, i) =>
                        i === idx ? { ...d, label: e.target.value } : d,
                      ),
                    )
                  }
                  placeholder={`Prompt label #${idx + 1} (e.g., Company Name)`}
                  className="min-w-48 flex-1 rounded border border-border bg-surface px-2.5 py-1.5 text-xs text-zinc-100 focus:border-accent focus:outline-none"
                />
                <select
                  value={draft.kind}
                  onChange={(e) =>
                    setIntakeDrafts((prev) =>
                      prev.map((d, i) =>
                        i === idx
                          ? {
                              ...d,
                              kind: e.target.value as "text" | "textarea",
                            }
                          : d,
                      ),
                    )
                  }
                  className="rounded border border-border bg-surface px-2 py-1.5 text-xs text-zinc-200"
                >
                  <option value="text">Short text</option>
                  <option value="textarea">Multiline</option>
                </select>
                <label className="flex items-center gap-1.5 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={draft.required}
                    onChange={(e) =>
                      setIntakeDrafts((prev) =>
                        prev.map((d, i) =>
                          i === idx ? { ...d, required: e.target.checked } : d,
                        ),
                      )
                    }
                    className="h-3.5 w-3.5 accent-accent"
                  />
                  Required
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setIntakeDrafts((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="rounded border border-danger/40 px-2 py-1 font-mono text-[11px] text-danger hover:bg-danger/10"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-end sm:col-span-4 sm:justify-end">
            <button
              type="submit"
              disabled={isCreating || !title.trim()}
              className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
            >
              {isCreating ? "Creating..." : "Create Dropbox Link"}
            </button>
          </div>
        </form>
      </section>

      {upgradeNotice && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 p-3.5 text-xs text-amber-200"
        >
          <span>{upgradeNotice}</span>
          <Link
            href="/app/billing"
            className="rounded bg-accent px-3 py-1.5 font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            View Plans &amp; Upgrade
          </Link>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/10 p-3.5 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      <section className="rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-base font-semibold text-zinc-100">
            Your Dropboxes ({dropboxes.length})
          </h2>
        </div>

        {dropboxes.length === 0 ? (
          <div className="p-8 text-center font-mono text-xs text-muted">
            No dropboxes created yet.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {dropboxes.map((d) => {
              const isFull = d.submissionCount >= d.maxSubmissions;
              const isOpen = d.liveStatus === "active" && !isFull;
              return (
                <div
                  key={d.id}
                  className="flex flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {d.liveStatus === "closed" ? (
                        <span className="rounded border border-danger/40 bg-danger/10 px-2 py-0.5 font-mono text-[11px] text-danger uppercase">
                          Closed
                        </span>
                      ) : d.liveStatus === "expired" ? (
                        <span className="rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[11px] text-muted uppercase">
                          Expired
                        </span>
                      ) : isFull ? (
                        <span className="rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning uppercase">
                          Full
                        </span>
                      ) : (
                        <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                          Active
                        </span>
                      )}
                      <span className="text-sm font-medium text-zinc-100">
                        {d.title}
                      </span>
                      {d.organizationName && (
                        <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 uppercase">
                          Team · {d.organizationName}
                          {d.activeRecipientCount !== null
                            ? ` · ${d.activeRecipientCount} keys`
                            : ""}
                        </span>
                      )}
                      {d.quorumThreshold !== null && d.quorumThreshold >= 2 && (
                        <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-300 uppercase">
                          {d.quorumThreshold}-of-N Quorum
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted">
                      <span>ID: {d.id}</span>
                      <span>
                        Submissions: {d.submissionCount}/{d.maxSubmissions}
                      </span>
                      <span>Max: {formatBytes(d.maxSizeBytes)}</span>
                      <span>
                        {d.liveStatus === "active"
                          ? formatRemainingTime(d.expiresAt, nowMs)
                          : d.liveStatus}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyDropboxLink(d.id)}
                      className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent"
                    >
                      {copiedId === d.id ? "Copied Link" : "Copy /u/ Link"}
                    </button>
                    {isOpen &&
                      (!d.organizationId ||
                        d.memberRole === "owner" ||
                        d.memberRole === "admin") && (
                      <button
                        type="button"
                        onClick={() => handleCloseDropbox(d.id)}
                        className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/20"
                      >
                        Close
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Client Deliveries
            </p>
            <h2 className="mt-1 text-base font-semibold text-zinc-100">
              Inbound Submissions ({inboundTransfers.length})
            </h2>
          </div>

          {keysUnlocked ? (
            <div className="flex items-center gap-3">
              <span className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
                IDENTITY KEY UNLOCKED IN RAM
              </span>
              <button
                type="button"
                onClick={handleLockKeys}
                className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500"
              >
                Lock Keys
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleUnlockPrivateKey}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="password"
                required
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                placeholder="Account password to unlock X25519 key"
                className="w-64 rounded border border-border bg-canvas px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={isUnlocking || !accountKeys?.kdfSalt}
                className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {isUnlocking ? "Unlocking..." : "Unlock Private Key"}
              </button>
            </form>
          )}
        </div>

        {decryptProgressLabel && (
          <div className="mt-4 rounded border border-accent/30 bg-accent/10 px-4 py-2.5 font-mono text-xs text-accent">
            {decryptProgressLabel}
          </div>
        )}

        {keysUnlocked && decryptedBundle && (
          <div className="mt-4 space-y-3 rounded-md border border-accent/40 bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-mono text-xs text-accent">
                  AES-256-GCM integrity verified · {decryptedBundle.files.length}{" "}
                  {decryptedBundle.files.length === 1 ? "file" : "files"} in RAM (
                  {formatBytes(decryptedBundle.totalSizeBytes)})
                </p>
                <p className="font-mono text-[11px] text-muted">
                  Transfer {decryptedBundle.transferId}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {decryptedBundle.files.length > 1 && (
                  <button
                    type="button"
                    onClick={handleDownloadAllEntries}
                    className="rounded bg-accent px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
                  >
                    Download All
                  </button>
                )}
                <button
                  type="button"
                  onClick={wipeDecryptedRam}
                  className="rounded border border-border bg-elevated px-2.5 py-1 text-xs text-muted hover:text-zinc-200"
                >
                  Wipe RAM
                </button>
              </div>
            </div>

            {decryptedBundle.intakeResponses &&
              decryptedBundle.intakeResponses.length > 0 && (
                <dl className="grid gap-2 rounded border border-border bg-surface p-3 text-xs sm:grid-cols-2">
                  {decryptedBundle.intakeResponses.map((resp) => (
                    <div key={resp.key}>
                      <dt className="font-mono text-[11px] text-muted uppercase">
                        {resp.label}
                      </dt>
                      <dd className="mt-0.5 whitespace-pre-wrap text-zinc-100">
                        {resp.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

            <ul className="divide-y divide-border rounded border border-border bg-surface">
              {decryptedBundle.files.map((entry, idx) => {
                const previewInfo = classifyPreviewableFile(
                  entry.name,
                  entry.mimeType,
                  entry.size,
                );
                const canPreview = previewInfo.kind !== "unsupported";

                return (
                  <li
                    key={`${entry.name}-${entry.byteOffset}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-zinc-100">
                        {entry.name}
                      </p>
                      <p className="font-mono text-[11px] text-muted">
                        {formatBytes(entry.size)}
                        {canPreview ? ` · ${previewInfo.label} previewable` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {canPreview && (
                        <button
                          type="button"
                          onClick={() => setPreviewEntry(entry)}
                          className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs text-accent hover:bg-accent/20"
                        >
                          Preview in RAM
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDownloadEntry(entry)}
                        className="rounded bg-accent px-3 py-1 font-semibold text-zinc-950 hover:bg-emerald-400"
                      >
                        Download
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <FilePreviewModal
          file={keysUnlocked ? previewEntry : null}
          decryptedChunks={keysUnlocked && decryptedBundle ? decryptedBundle.chunks : null}
          onClose={() => setPreviewEntry(null)}
          onDownload={handleDownloadEntry}
        />

        {inboundTransfers.length === 0 ? (
          <div className="py-8 text-center font-mono text-xs text-muted">
            No inbound submissions received yet.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-border">
            {inboundTransfers.map((item) => {
              const isAvailable =
                item.liveStatus === "active" || item.liveStatus === "viewed";
              const isDecrypting = decryptingId === item.id;
              const isQuorumItem =
                item.quorumThreshold !== null && item.quorumThreshold >= 2;
              const ceremonyPanelOpen = activeCeremonyTransferId === item.id;
              const ceremonyState = ceremoniesByTransfer[item.id];

              return (
                <div key={item.id} className="space-y-3 py-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] uppercase ${
                            item.liveStatus === "burned"
                              ? "border-danger/40 bg-danger/10 text-danger"
                              : item.liveStatus === "expired"
                                ? "border-border bg-elevated text-muted"
                                : "border-accent/40 bg-accent/10 text-accent"
                          }`}
                        >
                          {item.liveStatus}
                        </span>
                        <span className="text-sm font-medium text-zinc-100">
                          {item.dropboxTitle ?? "Dropbox submission"}
                        </span>
                        {item.organizationName && (
                          <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 uppercase">
                            Team · {item.organizationName}
                          </span>
                        )}
                        {isQuorumItem && (
                          <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-300 uppercase">
                            {item.quorumThreshold}-of-N Quorum
                          </span>
                        )}
                        <span className="font-mono text-xs text-muted">
                          {item.id}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-muted">
                        {formatBytes(item.totalSizeBytes)} · {item.chunkCount}{" "}
                        {item.chunkCount === 1 ? "chunk" : "chunks"} · Downloads:{" "}
                        {item.downloadCount} ·{" "}
                        {isAvailable
                          ? formatRemainingTime(item.expiresAt, nowMs)
                          : item.storagePurgedAt
                            ? "Storage purged"
                            : item.liveStatus}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {isAvailable && (
                        <>
                          {item.hasKeyEnvelope ? (
                            isQuorumItem ? (
                              <button
                                type="button"
                                disabled={!keysUnlocked || isDecrypting}
                                onClick={() =>
                                  ceremonyPanelOpen
                                    ? setActiveCeremonyTransferId(null)
                                    : void handleLoadCeremonies(item.id)
                                }
                                className="rounded border border-amber-500/50 bg-amber-500/15 px-3.5 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                {ceremonyPanelOpen
                                  ? "Hide Quorum"
                                  : "Quorum Ceremony"}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!keysUnlocked || isDecrypting}
                                onClick={() => handleDecryptSubmission(item)}
                                className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                {isDecrypting
                                  ? "Decrypting..."
                                  : "Decrypt & Download"}
                              </button>
                            )
                          ) : (
                            <span className="rounded border border-border bg-canvas px-2.5 py-1 font-mono text-[11px] text-muted">
                              Uploaded before you joined
                            </span>
                          )}
                          {item.canBurn && (
                            <button
                              type="button"
                              onClick={() => handleBurnSubmission(item.id)}
                              className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/20"
                            >
                              Revoke / Burn
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {isQuorumItem && ceremonyPanelOpen && (
                    <div className="space-y-3 rounded-md border border-amber-500/30 bg-canvas p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-amber-300 uppercase">
                          Quorum Unlock Ceremony ({item.quorumThreshold} shares
                          required)
                        </span>
                        <button
                          type="button"
                          disabled={ceremonyBusyKey !== null}
                          onClick={() => void handleStartCeremony(item.id)}
                          className="rounded border border-accent/40 bg-accent/15 px-3 py-1 font-semibold text-accent hover:bg-accent/25 disabled:opacity-40"
                        >
                          {ceremonyBusyKey === `start-${item.id}`
                            ? "Starting..."
                            : "Start Ceremony"}
                        </button>
                      </div>

                      {ceremonyState?.loading && (
                        <p className="font-mono text-muted">
                          Loading active quorum ceremonies...
                        </p>
                      )}
                      {ceremonyState?.error && (
                        <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-danger">
                          {ceremonyState.error}
                        </p>
                      )}
                      {!ceremonyState?.loading &&
                        (ceremonyState?.ceremonies.length ?? 0) === 0 && (
                          <p className="text-muted">
                            No active ceremonies. Start one to invite peer
                            approvals.
                          </p>
                        )}
                      {ceremonyState?.ceremonies.map((c) => {
                        const isInitiator = c.initiator_user_id === userId;
                        const hasApproved = c.approvals.some(
                          (a) => a.approver_user_id === userId,
                        );
                        const hasLocalCeremonyKey =
                          ceremonyKeysRef.current.has(c.id);
                        const thresholdMet =
                          c.valid_total_shares >= c.required_shares;

                        return (
                          <div
                            key={c.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-surface px-3 py-2.5"
                          >
                            <div className="space-y-0.5">
                              <p className="font-mono text-zinc-200">
                                Initiated by {c.initiator_email} · Approvals:{" "}
                                {c.valid_total_shares}/{c.required_shares}
                              </p>
                              <p className="font-mono text-[11px] text-muted">
                                Ceremony {c.id.slice(0, 8)} ·{" "}
                                {c.approvals.length > 0
                                  ? `Approved by ${c.approvals.map((a) => a.approver_email).join(", ")}`
                                  : "Awaiting peer share approval"}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {!isInitiator && !hasApproved && (
                                <button
                                  type="button"
                                  disabled={
                                    ceremonyBusyKey !== null || !keysUnlocked
                                  }
                                  onClick={() =>
                                    void handleApproveCeremony(
                                      item.id,
                                      c.id,
                                      c.ceremony_public_key,
                                    )
                                  }
                                  className="rounded border border-sky-500/40 bg-sky-500/15 px-3 py-1 font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-40"
                                >
                                  {ceremonyBusyKey === `approve-${c.id}`
                                    ? "Approving..."
                                    : "Approve Share"}
                                </button>
                              )}
                              {!isInitiator && hasApproved && (
                                <span className="font-mono text-[11px] text-accent">
                                  Approved
                                </span>
                              )}
                              {isInitiator && (
                                <button
                                  type="button"
                                  disabled={
                                    ceremonyBusyKey !== null ||
                                    !hasLocalCeremonyKey ||
                                    !thresholdMet ||
                                    !keysUnlocked
                                  }
                                  onClick={() =>
                                    void handleFinalizeCeremony(item, c.id)
                                  }
                                  className="rounded bg-accent px-3 py-1 font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                                >
                                  {ceremonyBusyKey === `finalize-${c.id}`
                                    ? "Finalizing..."
                                    : hasLocalCeremonyKey
                                      ? "Finalize & Decrypt"
                                      : "Key in Creator Tab Only"}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
