"use client";

import { useEffect, useRef, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { ClipboardCountdownPill } from "@/components/shared/ClipboardCountdownPill";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { useClipboardAutoClear } from "@/components/shared/useClipboardAutoClear";
import {
  type ContactsWorkspaceData,
  type IncomingContactDropItem,
} from "@/lib/contacts/validation";
import {
  buildBundleManifest,
  type BundleFileEntry,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  decodeBase64Url,
  decryptChunks,
  decryptMetadata,
  deriveTransferKeys,
  encodeBase64Url,
  encryptChunks,
  encryptMetadata,
  extractFileSlices,
  fromBlobs,
  generateMasterTransferKey,
  normalizeTransferFiles,
  type TransferMetadata,
  unwrapMtkForRecipient,
  wrapMtkForRecipient,
  zeroByteBuffers,
} from "@/lib/crypto";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import { formatBytes } from "@/lib/transfers/format";
import { formatRemainingTime } from "@/lib/transfers/status";

type PayloadMode = "secret" | "file";
type ExpirationPresetId = "24h" | "burn" | "1h" | "3d" | "7d";

interface ExpirationPreset {
  id: ExpirationPresetId;
  label: string;
  ttlSeconds: number;
  burnAfterView: boolean;
}

const EXPIRATION_PRESETS: readonly ExpirationPreset[] = [
  { id: "24h", label: "24 hours (Default)", ttlSeconds: 86400, burnAfterView: false },
  { id: "burn", label: "Burn After Viewing (1 reveal)", ttlSeconds: 604800, burnAfterView: true },
  { id: "1h", label: "1 hour", ttlSeconds: 3600, burnAfterView: false },
  { id: "3d", label: "3 days", ttlSeconds: 259200, burnAfterView: false },
  { id: "7d", label: "7 days (Max)", ttlSeconds: 604800, burnAfterView: false },
];

interface ContactsConsoleProps {
  initialWorkspace: ContactsWorkspaceData;
  planTier?: PlanTier;
}

export function ContactsConsole({
  initialWorkspace,
  planTier = "free",
}: ContactsConsoleProps) {
  const limits = getPlanLimits(planTier);
  const {
    isUnlocked: keysUnlocked,
    getPrivateKey,
    unlockWithPassword,
    lockKeys,
  } = useVaultKey();
  const sendSectionRef = useRef<HTMLElement | null>(null);
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const clipboard = useClipboardAutoClear(30);

  const [workspace, setWorkspace] = useState<ContactsWorkspaceData>(initialWorkspace);
  const [nowMs, setNowMs] = useState<number>(initialWorkspace.nowMs);

  // Pairing & fingerprint state
  const [copiedOwnFingerprint, setCopiedOwnFingerprint] = useState(false);
  const [requestEmail, setRequestEmail] = useState("");
  const [isSendingRequest, setIsSendingRequest] = useState(false);
  const [busyContactId, setBusyContactId] = useState<string | null>(null);

  // Send direct contact drop state
  const [selectedRecipientId, setSelectedRecipientId] = useState<string>(
    initialWorkspace.acceptedContacts[0]?.contactUserId ?? "",
  );
  const [mode, setMode] = useState<PayloadMode>("secret");
  const [secretText, setSecretText] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [presetId, setPresetId] = useState<ExpirationPresetId>("24h");
  const [isSendingDrop, setIsSendingDrop] = useState(false);
  const [sendProgressLabel, setSendProgressLabel] = useState<string | null>(null);
  const [sendSuccessMessage, setSendSuccessMessage] = useState<string | null>(null);

  // Key unlock & inbound contact drop decryption state
  const [unlockPassword, setUnlockPassword] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [decryptingDropId, setDecryptingDropId] = useState<string | null>(null);
  const [decryptProgressLabel, setDecryptProgressLabel] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<{
    transferId: string;
    senderEmail: string | null;
    text: string;
    burnedOnReveal: boolean;
  } | null>(null);
  const [showRevealedText, setShowRevealedText] = useState(false);
  const [decryptedBundle, setDecryptedBundle] = useState<{
    transferId: string;
    senderEmail: string | null;
    burnedOnReveal: boolean;
    files: BundleFileEntry[];
    totalSizeBytes: number;
    chunks: Uint8Array<ArrayBuffer>[];
  } | null>(null);
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    const activeDownloadUrls = activeDownloadUrlsRef.current;
    const clearRamBuffers = () => {
      for (const url of activeDownloadUrls) {
        URL.revokeObjectURL(url);
      }
      activeDownloadUrls.clear();
      if (decryptedChunksRef.current.length > 0) {
        zeroByteBuffers(decryptedChunksRef.current);
        decryptedChunksRef.current = [];
      }
    };

    window.addEventListener("pagehide", clearRamBuffers);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", clearRamBuffers);
      clearRamBuffers();
    };
  }, []);

  useEffect(() => {
    if (!keysUnlocked && decryptedChunksRef.current.length > 0) {
      zeroByteBuffers(decryptedChunksRef.current);
      decryptedChunksRef.current = [];
    }
  }, [keysUnlocked]);

  const effectiveRecipientId = workspace.acceptedContacts.some(
    (c) => c.contactUserId === selectedRecipientId,
  )
    ? selectedRecipientId
    : (workspace.acceptedContacts[0]?.contactUserId ?? "");

  const selectedRecipient =
    workspace.acceptedContacts.find(
      (c) => c.contactUserId === effectiveRecipientId,
    ) ?? null;

  const selectedPreset =
    EXPIRATION_PRESETS.find((p) => p.id === presetId) ?? EXPIRATION_PRESETS[0]!;

  const canSendDrop =
    !isSendingDrop &&
    selectedRecipient !== null &&
    ((mode === "secret" && secretText.length > 0) ||
      (mode === "file" && selectedFiles.length > 0));

  async function refreshWorkspace() {
    const res = await fetch("/api/contacts", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("Could not refresh contacts workspace.");
    }
    const fresh = (await res.json()) as ContactsWorkspaceData;
    setWorkspace(fresh);
    setNowMs(fresh.nowMs);
  }

  async function handleCopyOwnFingerprint() {
    try {
      await navigator.clipboard.writeText(workspace.myFingerprint);
      setCopiedOwnFingerprint(true);
      window.setTimeout(() => setCopiedOwnFingerprint(false), 2000);
    } catch {
      setErrorMessage("Clipboard blocked. Copy your key fingerprint manually.");
    }
  }

  async function handleSendRequest(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!requestEmail.trim() || isSendingRequest) return;

    setIsSendingRequest(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/contacts/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: requestEmail.trim() }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to send contact request.");
      }

      setRequestEmail("");
      await refreshWorkspace();
      setStatusMessage("Pairing request sent.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to send contact request.",
      );
    } finally {
      setIsSendingRequest(false);
    }
  }

  async function handleAcceptRequest(contactId: string) {
    setBusyContactId(contactId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/contacts/${contactId}/accept`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to accept contact request.");
      }

      await refreshWorkspace();
      setStatusMessage(
        "Contact accepted. Verify their SHA-256 key fingerprint out-of-band before sending sensitive drops.",
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to accept request.",
      );
    } finally {
      setBusyContactId(null);
    }
  }

  async function handleToggleVerify(contactId: string, nextVerified: boolean) {
    setBusyContactId(contactId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/contacts/${contactId}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verified: nextVerified }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        fingerprint_verified?: boolean;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to update verification state.");
      }

      setWorkspace((prev) => ({
        ...prev,
        acceptedContacts: prev.acceptedContacts.map((c) =>
          c.id === contactId
            ? {
              ...c,
              fingerprintVerified:
                data?.fingerprint_verified ?? nextVerified,
            }
            : c,
        ),
      }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to update verification state.",
      );
    } finally {
      setBusyContactId(null);
    }
  }

  async function handleRevokeContact(contactId: string) {
    setBusyContactId(contactId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/contacts/${contactId}/revoke`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to revoke contact.");
      }

      await refreshWorkspace();
      setStatusMessage("Contact pairing revoked on both accounts.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to revoke contact.",
      );
    } finally {
      setBusyContactId(null);
    }
  }

  async function handleSendDirectDrop(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canSendDrop || !selectedRecipient) return;

    setIsSendingDrop(true);
    setSendProgressLabel("Initializing encrypted drop...");
    setSendSuccessMessage(null);
    setErrorMessage(null);

    let mtk: Uint8Array<ArrayBuffer> | null = null;
    try {
      let totalSizeBytes = 0;
      let metadata: TransferMetadata;
      let payloadInput: Uint8Array<ArrayBuffer> | Blob | ReturnType<typeof fromBlobs>;

      if (mode === "secret") {
        const encodedText = new TextEncoder().encode(secretText);
        totalSizeBytes = encodedText.byteLength;
        const chunkCount = calculateChunkCount(totalSizeBytes);
        metadata = {
          version: 1,
          kind: "secret",
          mimeType: "text/plain; charset=utf-8",
          originalSizeBytes: totalSizeBytes,
          chunkCount,
          chunkSizeBytes: CHUNK_SIZE_BYTES,
        };
        payloadInput = encodedText;
      } else if (selectedFiles.length === 0) {
        throw new Error("Select at least one file to encrypt.");
      } else if (selectedFiles.length === 1) {
        const single = selectedFiles[0]!;
        totalSizeBytes = single.size;
        const chunkCount = calculateChunkCount(totalSizeBytes);
        metadata = {
          version: 1,
          kind: "file",
          filename: single.name,
          mimeType: single.type || "application/octet-stream",
          originalSizeBytes: totalSizeBytes,
          chunkCount,
          chunkSizeBytes: CHUNK_SIZE_BYTES,
        };
        payloadInput = single;
      } else {
        metadata = buildBundleManifest(selectedFiles, CHUNK_SIZE_BYTES);
        totalSizeBytes = metadata.originalSizeBytes;
        payloadInput = fromBlobs(selectedFiles);
      }

      const initRes = await fetch("/api/transfers/contact-drop/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient_id: selectedRecipient.contactUserId,
          chunk_count: metadata.chunkCount,
          total_size_bytes: totalSizeBytes,
          ttl_seconds: selectedPreset.ttlSeconds,
          burn_after_view: selectedPreset.burnAfterView,
        }),
      });

      const initData = (await initRes.json().catch(() => null)) as {
        error?: string;
        transfer_uuid?: string;
        upload_urls?: string[];
      } | null;

      if (
        !initRes.ok ||
        !initData?.transfer_uuid ||
        !Array.isArray(initData.upload_urls)
      ) {
        throw new Error(
          initData?.error ?? "Failed to initialize direct contact drop.",
        );
      }

      const transferUuid = initData.transfer_uuid;
      const uploadUrls = initData.upload_urls;

      mtk = generateMasterTransferKey();
      const [wrapped, subkeys] = await Promise.all([
        wrapMtkForRecipient(
          mtk,
          decodeBase64Url(selectedRecipient.publicKey),
          transferUuid,
        ),
        deriveTransferKeys(mtk, transferUuid),
      ]);

      const encryptedMetadata = await encryptMetadata(
        metadata,
        subkeys.metadataKey,
        transferUuid,
      );

      for await (const chunk of encryptChunks(payloadInput, {
        payloadKey: subkeys.payloadKey,
        transferUuid,
      })) {
        const uploadUrl = uploadUrls[chunk.chunkIndex];
        if (!uploadUrl) {
          throw new Error(`Missing upload URL for chunk ${chunk.chunkIndex}.`);
        }

        setSendProgressLabel(
          `Encrypting & uploading chunk ${chunk.chunkIndex + 1} of ${chunk.totalChunks}...`,
        );

        const putRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: chunk.ciphertext,
        });
        if (!putRes.ok) {
          throw new Error(
            `Chunk ${chunk.chunkIndex + 1} upload failed (HTTP ${putRes.status}).`,
          );
        }
      }

      setSendProgressLabel("Finalizing zero-knowledge recipient envelope...");
      const completeRes = await fetch(
        `/api/transfers/contact-drop/${transferUuid}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ephemeral_public_key: encodeBase64Url(wrapped.ephemeralPublicKey),
            wrapped_mtk: encodeBase64Url(wrapped.wrappedMtk),
            recipient_key_version: selectedRecipient.keyVersion,
            encrypted_metadata: encodeBase64Url(encryptedMetadata),
          }),
        },
      );

      const completeData = (await completeRes.json().catch(() => null)) as {
        error?: string;
        transfer_uuid?: string;
      } | null;

      if (!completeRes.ok || !completeData?.transfer_uuid) {
        throw new Error(
          completeData?.error ?? "Failed to complete direct contact drop.",
        );
      }

      setSecretText("");
      setSelectedFiles([]);
      setSendSuccessMessage(
        `Direct encrypted drop delivered to ${selectedRecipient.email} (${completeData.transfer_uuid}).`,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to encrypt and send direct drop.",
      );
    } finally {
      if (mtk) {
        mtk.fill(0);
      }
      setIsSendingDrop(false);
      setSendProgressLabel(null);
    }
  }

  async function handleUnlockPrivateKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!workspace.accountKeys?.kdfSalt || !unlockPassword) return;

    setIsUnlocking(true);
    setErrorMessage(null);
    try {
      await unlockWithPassword({
        password: unlockPassword,
        kdfSaltB64: workspace.accountKeys.kdfSalt,
        encryptedPrivateKeyB64: workspace.accountKeys.encryptedPrivateKey,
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
    clipboard.resetClipboardStatus();
    lockKeys();
    setRevealedSecret(null);
    setShowRevealedText(false);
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

  async function handleDecryptDrop(item: IncomingContactDropItem) {
    const privKey = getPrivateKey();
    if (!privKey) {
      setErrorMessage("Unlock your identity private key above first.");
      return;
    }

    wipeDecryptedRam();
    clipboard.resetClipboardStatus();
    setDecryptingDropId(item.id);
    setDecryptProgressLabel("Requesting encrypted drop payload...");
    setRevealedSecret(null);
    setShowRevealedText(false);
    setErrorMessage(null);

    let mtk: Uint8Array | null = null;
    try {
      const res = await fetch(`/api/transfers/${item.id}/decrypt-inbound`, {
        method: "POST",
      });

      if (res.status === 410) {
        setWorkspace((prev) => ({
          ...prev,
          incomingDrops: prev.incomingDrops.map((d) =>
            d.id === item.id
              ? { ...d, status: "expired", liveStatus: "expired" }
              : d,
          ),
        }));
        throw new Error("This contact drop has expired or already burned.");
      }

      if (!res.ok) {
        throw new Error(`Failed to fetch contact drop (HTTP ${res.status}).`);
      }

      const data = (await res.json()) as {
        transfer_uuid: string;
        recipient_key_version?: number;
        encrypted_metadata: string;
        ephemeral_public_key: string;
        wrapped_mtk: string;
        chunk_count: number;
        burn_after_view: boolean;
        download_urls: string[];
      };

      const decryptKey = getPrivateKey(data.recipient_key_version) ?? privKey;
      mtk = await unwrapMtkForRecipient(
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

      if (data.burn_after_view) {
        await fetch(`/api/transfers/${data.transfer_uuid}/confirm-burn`, {
          method: "POST",
        }).catch(() => undefined);
      }

      if (metadata.kind === "secret") {
        const text = await new Blob(parts, {
          type: "text/plain;charset=utf-8",
        }).text();
        zeroByteBuffers(parts);
        setRevealedSecret({
          transferId: item.id,
          senderEmail: item.senderEmail,
          text,
          burnedOnReveal: data.burn_after_view,
        });
      } else {
        const files = normalizeTransferFiles(
          metadata,
          `contact-drop-${item.id.slice(0, 8)}`,
        );
        decryptedChunksRef.current = parts;
        setDecryptedBundle({
          transferId: item.id,
          senderEmail: item.senderEmail,
          burnedOnReveal: data.burn_after_view,
          files,
          totalSizeBytes: metadata.originalSizeBytes,
          chunks: parts,
        });
      }

      setWorkspace((prev) => ({
        ...prev,
        incomingDrops: prev.incomingDrops.map((d) =>
          d.id === item.id
            ? {
              ...d,
              downloadCount: d.downloadCount + 1,
              status: data.burn_after_view ? "burned" : d.status,
              liveStatus: data.burn_after_view ? "burned" : "viewed",
              storagePurgedAt: data.burn_after_view
                ? new Date().toISOString()
                : d.storagePurgedAt,
            }
            : d,
        ),
      }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to decrypt contact drop.",
      );
    } finally {
      if (mtk) {
        mtk.fill(0);
      }
      setDecryptingDropId(null);
      setDecryptProgressLabel(null);
    }
  }

  async function handleBurnDrop(transferId: string) {
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/transfers/${transferId}/burn`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to burn contact drop.");
      }

      setWorkspace((prev) => ({
        ...prev,
        incomingDrops: prev.incomingDrops.map((d) =>
          d.id === transferId
            ? {
              ...d,
              status: "burned",
              liveStatus: "burned",
              storagePurgedAt: new Date().toISOString(),
            }
            : d,
        ),
      }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to burn contact drop.",
      );
    }
  }

  async function handleCopyRevealedSecret() {
    if (!revealedSecret) return;
    const ok = await clipboard.copyWithAutoClear(revealedSecret.text);
    if (!ok && clipboard.errorMessage) {
      setErrorMessage(clipboard.errorMessage);
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Zero-Knowledge Identity
            </p>
            <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
              Verified Contacts & Direct Drops
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Pair with trusted Gateward accounts, verify SHA-256 X25519
              fingerprints out-of-band, and exchange direct end-to-end
              encrypted drops.
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-md border border-border bg-canvas p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] tracking-wider text-muted uppercase">
              Your X25519 Public Key SHA-256 Fingerprint ({workspace.myEmail})
            </span>
            <button
              type="button"
              onClick={handleCopyOwnFingerprint}
              className="rounded border border-border bg-elevated px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-accent/60 hover:text-accent"
            >
              {copiedOwnFingerprint ? "Copied" : "Copy Fingerprint"}
            </button>
          </div>
          <p className="mt-2 font-mono text-xs break-all text-accent sm:text-sm">
            {workspace.myFingerprint}
          </p>
        </div>

        <form
          onSubmit={handleSendRequest}
          className="mt-5 flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <label
              htmlFor="contact-email"
              className="block font-mono text-xs text-muted uppercase"
            >
              Add Contact by Account Email
            </label>
            <input
              id="contact-email"
              type="email"
              required
              value={requestEmail}
              onChange={(e) => setRequestEmail(e.target.value)}
              placeholder="colleague@company.com"
              className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isSendingRequest || !requestEmail.trim()}
            className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40"
          >
            {isSendingRequest ? "Sending..." : "Send Pairing Request"}
          </button>
        </form>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/10 p-3.5 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="rounded-md border border-accent/40 bg-accent/10 p-3.5 text-xs text-emerald-200"
        >
          {statusMessage}
        </div>
      )}

      {(workspace.incomingRequests.length > 0 ||
        workspace.outgoingRequests.length > 0) && (
          <section className="rounded-lg border border-border bg-surface p-6">
            <h2 className="text-base font-semibold text-zinc-100">
              Pending Pairing Requests (
              {workspace.incomingRequests.length +
                workspace.outgoingRequests.length}
              )
            </h2>

            <div className="mt-4 divide-y divide-border">
              {workspace.incomingRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning uppercase">
                        Incoming Request
                      </span>
                      <span className="text-sm font-medium text-zinc-100">
                        {req.email}
                      </span>
                    </div>
                    <p className="font-mono text-xs break-all text-muted">
                      {req.fingerprint}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busyContactId === req.id}
                      onClick={() => handleAcceptRequest(req.id)}
                      className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      disabled={busyContactId === req.id}
                      onClick={() => handleRevokeContact(req.id)}
                      className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/20 disabled:opacity-40"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}

              {workspace.outgoingRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[11px] text-zinc-300 uppercase">
                        Awaiting Acceptance
                      </span>
                      <span className="text-sm font-medium text-zinc-100">
                        {req.email}
                      </span>
                    </div>
                    <p className="font-mono text-xs break-all text-muted">
                      {req.fingerprint}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busyContactId === req.id}
                      onClick={() => handleRevokeContact(req.id)}
                      className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-danger/60 hover:text-danger disabled:opacity-40"
                    >
                      Cancel Request
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

      <section className="rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-base font-semibold text-zinc-100">
            Contacts Directory ({workspace.acceptedContacts.length})
          </h2>
        </div>

        {workspace.acceptedContacts.length === 0 ? (
          <div className="p-8 text-center font-mono text-xs text-muted">
            No accepted contacts yet. Send a pairing request above.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {workspace.acceptedContacts.map((contact) => (
              <div
                key={contact.id}
                className="flex flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {contact.fingerprintVerified ? (
                      <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                        Verified
                      </span>
                    ) : (
                      <span className="rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning uppercase">
                        Unverified
                      </span>
                    )}
                    <span className="text-sm font-medium text-zinc-100">
                      {contact.email}
                    </span>
                  </div>

                  <p className="font-mono text-xs break-all text-zinc-400">
                    {contact.fingerprint}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyContactId === contact.id}
                    onClick={() =>
                      handleToggleVerify(
                        contact.id,
                        !contact.fingerprintVerified,
                      )
                    }
                    className={`rounded border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${contact.fingerprintVerified
                      ? "border-border bg-elevated text-zinc-300 hover:border-zinc-500"
                      : "border-accent/50 bg-accent/10 text-accent hover:bg-accent/20"
                      }`}
                  >
                    {contact.fingerprintVerified
                      ? "Unverify Fingerprint"
                      : "Mark Fingerprint Verified"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRecipientId(contact.contactUserId);
                      sendSectionRef.current?.scrollIntoView({
                        behavior: "smooth",
                      });
                    }}
                    className="rounded border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-accent/60 hover:text-accent"
                  >
                    Send Drop
                  </button>
                  <button
                    type="button"
                    disabled={busyContactId === contact.id}
                    onClick={() => handleRevokeContact(contact.id)}
                    className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/20 disabled:opacity-40"
                  >
                    Revoke
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section
        ref={sendSectionRef}
        className="rounded-lg border border-border bg-surface p-6"
      >
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Account-to-Account X25519
        </p>
        <h2 className="mt-1 text-base font-semibold text-zinc-100">
          Send Direct Contact Drop
        </h2>

        {workspace.acceptedContacts.length === 0 ? (
          <p className="mt-3 font-mono text-xs text-muted">
            Accept at least one contact pairing to send direct drops.
          </p>
        ) : (
          <form onSubmit={handleSendDirectDrop} className="mt-5 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="drop-recipient"
                  className="block font-mono text-xs text-muted uppercase"
                >
                  Recipient Contact
                </label>
                <select
                  id="drop-recipient"
                  value={effectiveRecipientId}
                  onChange={(e) => setSelectedRecipientId(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
                >
                  {workspace.acceptedContacts.map((c) => (
                    <option key={c.id} value={c.contactUserId}>
                      {c.email} (
                      {c.fingerprintVerified ? "Verified" : "Unverified"})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="drop-ttl"
                  className="block font-mono text-xs text-muted uppercase"
                >
                  Expiration Window
                </label>
                <select
                  id="drop-ttl"
                  value={presetId}
                  onChange={(e) =>
                    setPresetId(e.target.value as ExpirationPresetId)
                  }
                  className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
                >
                  {EXPIRATION_PRESETS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedRecipient && !selectedRecipient.fingerprintVerified && (
              <div className="rounded border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-amber-200">
                Tip: You have not marked {selectedRecipient.email}&apos;s SHA-256
                key fingerprint as verified out-of-band yet.
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode("secret")}
                className={`rounded-md border px-3.5 py-1.5 text-xs font-medium transition-colors ${mode === "secret"
                  ? "border-accent bg-accent/15 text-accent"
                  : "border-border bg-canvas text-zinc-300 hover:border-zinc-500"
                  }`}
              >
                Text Secret
              </button>
              <button
                type="button"
                onClick={() => setMode("file")}
                className={`rounded-md border px-3.5 py-1.5 text-xs font-medium transition-colors ${mode === "file"
                  ? "border-accent bg-accent/15 text-accent"
                  : "border-border bg-canvas text-zinc-300 hover:border-zinc-500"
                  }`}
              >
                File Upload
              </button>
            </div>

            {mode === "secret" ? (
              <div>
                <label
                  htmlFor="drop-secret"
                  className="block font-mono text-xs text-muted uppercase"
                >
                  Encrypted Text Payload (Browser-Only)
                </label>
                <textarea
                  id="drop-secret"
                  rows={4}
                  value={secretText}
                  onChange={(e) => setSecretText(e.target.value)}
                  placeholder="Paste API key, recovery phrase, or confidential note..."
                  className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                />
              </div>
            ) : (
              <MultiFileDropzone
                inputId="contact-drop-file"
                files={selectedFiles}
                maxFiles={limits.maxFilesPerBundle}
                maxTotalBytes={limits.maxTransferSizeBytes}
                disabled={isSendingDrop}
                onChange={(nextFiles) => {
                  setSelectedFiles(nextFiles);
                  setErrorMessage(null);
                }}
                onValidationError={(msg) => setErrorMessage(msg)}
                caption={`5 MiB encrypted chunk streaming (up to ${limits.maxFilesPerBundle} files, ${formatBytes(limits.maxTransferSizeBytes)} max)`}
              />
            )}

            {sendProgressLabel && (
              <div className="rounded border border-accent/30 bg-accent/10 px-4 py-2.5 font-mono text-xs text-accent">
                {sendProgressLabel}
              </div>
            )}

            {sendSuccessMessage && (
              <div className="rounded border border-accent/40 bg-accent/10 px-4 py-2.5 text-xs text-emerald-200">
                {sendSuccessMessage}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!canSendDrop}
                className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isSendingDrop ? "Encrypting & Sending..." : "Send Direct Drop"}
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Direct Inbox
            </p>
            <h2 className="mt-1 text-base font-semibold text-zinc-100">
              Incoming Contact Drops ({workspace.incomingDrops.length})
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
                disabled={isUnlocking || !workspace.accountKeys?.kdfSalt}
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
                  From {decryptedBundle.senderEmail ?? "paired contact"}
                  {decryptedBundle.burnedOnReveal ? " · Burned after viewing" : ""}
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

        {keysUnlocked && revealedSecret && (
          <div className="mt-4 space-y-3 rounded-md border border-accent/40 bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs text-accent">
                Decrypted Secret from{" "}
                {revealedSecret.senderEmail ?? "paired contact"}
                {revealedSecret.burnedOnReveal
                  ? " · Burned after viewing"
                  : ""}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <ClipboardCountdownPill
                  status={clipboard.status}
                  secondsLeft={clipboard.secondsLeft}
                  onClearNow={() => void clipboard.clearNow()}
                />
                <button
                  type="button"
                  onClick={() => setShowRevealedText((prev) => !prev)}
                  className="rounded border border-border bg-elevated px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-500"
                >
                  {showRevealedText ? "Hide" : "Show"}
                </button>
                <button
                  type="button"
                  onClick={handleCopyRevealedSecret}
                  className="rounded border border-border bg-elevated px-2.5 py-1 text-xs text-zinc-200 hover:border-accent/60 hover:text-accent"
                >
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clipboard.resetClipboardStatus();
                    setRevealedSecret(null);
                    setShowRevealedText(false);
                  }}
                  className="rounded border border-border bg-elevated px-2.5 py-1 text-xs text-muted hover:text-zinc-200"
                >
                  Dismiss
                </button>
              </div>
            </div>
            <pre className="overflow-x-auto rounded border border-border bg-surface p-3 font-mono text-xs whitespace-pre-wrap break-all text-zinc-100">
              {showRevealedText
                ? revealedSecret.text
                : "••••••••••••••••••••••••••••••••"}
            </pre>
          </div>
        )}

        {workspace.incomingDrops.length === 0 ? (
          <div className="py-8 text-center font-mono text-xs text-muted">
            No incoming contact drops yet.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-border">
            {workspace.incomingDrops.map((item) => {
              const isAvailable =
                item.liveStatus === "active" || item.liveStatus === "viewed";
              const isDecrypting = decryptingDropId === item.id;

              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] uppercase ${item.liveStatus === "burned"
                          ? "border-danger/40 bg-danger/10 text-danger"
                          : item.liveStatus === "expired"
                            ? "border-border bg-elevated text-muted"
                            : "border-accent/40 bg-accent/10 text-accent"
                          }`}
                      >
                        {item.liveStatus}
                      </span>
                      {item.burnAfterView && (
                        <span className="rounded border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning uppercase">
                          Burn After Viewing
                        </span>
                      )}
                      <span className="text-sm font-medium text-zinc-100">
                        From {item.senderEmail ?? "former contact"}
                      </span>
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
                        <button
                          type="button"
                          disabled={!keysUnlocked || isDecrypting}
                          onClick={() => handleDecryptDrop(item)}
                          className="rounded bg-accent px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {isDecrypting
                            ? "Decrypting..."
                            : "Decrypt & View/Download"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBurnDrop(item.id)}
                          className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/20"
                        >
                          Revoke / Burn
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
