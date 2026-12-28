"use client";

import { useEffect, useRef, useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { ContactDirectDropCard } from "@/components/contacts/ContactDirectDropCard";
import { ContactsPairingTab } from "@/components/contacts/ContactsPairingTab";
import { PendingInvitesTab } from "@/components/contacts/PendingInvitesTab";
import {
  EXPIRATION_PRESETS,
  type ContactsTabId,
  type DecryptedContactBundle,
  type ExpirationPresetId,
  type PayloadMode,
  type RevealedContactSecret,
} from "@/components/contacts/types";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmModal,
  CopyButton,
  Input,
  PageGuide,
  SectionHeader,
  Tabs,
  useToast,
  type TabItem,
} from "@/components/ui";
import type {
  ContactsWorkspaceData,
  IncomingContactDropItem,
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
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";

interface ContactsConsoleProps {
  initialWorkspace: ContactsWorkspaceData;
  planTier?: PlanTier;
}

export function ContactsConsole({
  initialWorkspace,
  planTier = "free",
}: ContactsConsoleProps) {
  const toast = useToast();
  const limits = getPlanLimits(planTier);
  const {
    isUnlocked: keysUnlocked,
    canUnlockWithPasskeyPrf,
    openUnlockModal,
    getPrivateKey,
    unlockWithPassword,
    lockKeys,
  } = useVaultKey();
  const decryptedChunksRef = useRef<Uint8Array<ArrayBuffer>[]>([]);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());

  const [activeTab, setActiveTab] = useState<ContactsTabId>("contacts");
  const [workspace, setWorkspace] =
    useState<ContactsWorkspaceData>(initialWorkspace);
  const [nowMs, setNowMs] = useState<number>(initialWorkspace.nowMs);

  // Pairing & fingerprint state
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
  const [sendProgressLabel, setSendProgressLabel] = useState<string | null>(
    null,
  );
  const [sendSuccessMessage, setSendSuccessMessage] = useState<string | null>(
    null,
  );

  // Key unlock & inbound contact drop decryption state
  const [unlockPassword, setUnlockPassword] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [decryptingDropId, setDecryptingDropId] = useState<string | null>(null);
  const [decryptProgressLabel, setDecryptProgressLabel] = useState<
    string | null
  >(null);
  const [revealedSecret, setRevealedSecret] =
    useState<RevealedContactSecret | null>(null);
  const [showRevealedText, setShowRevealedText] = useState(false);
  const [decryptedBundle, setDecryptedBundle] =
    useState<DecryptedContactBundle | null>(null);
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingRevokeContactId, setPendingRevokeContactId] = useState<
    string | null
  >(null);
  const [pendingBurnDropId, setPendingBurnDropId] = useState<string | null>(
    null,
  );
  const [confirmBusy, setConfirmBusy] = useState(false);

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
    if (keysUnlocked) return;
    if (decryptedChunksRef.current.length > 0) {
      zeroByteBuffers(decryptedChunksRef.current);
      decryptedChunksRef.current = [];
    }
    queueMicrotask(() => {
      setRevealedSecret(null);
      setShowRevealedText(false);
    });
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
      toast.success("Pairing request sent", "Your contact can accept it from their Contacts tab.");
      setActiveTab("invites");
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
      toast.success(
        "Contact accepted",
        "Verify their key fingerprint out-of-band before sending sensitive drops.",
      );
      setActiveTab("contacts");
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
      toast.info("Contact revoked", "Direct contact pairing removed on both accounts.");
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
      let payloadInput:
        | Uint8Array<ArrayBuffer>
        | Blob
        | ReturnType<typeof fromBlobs>;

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
        burn_token?: string;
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

      if (data.burn_after_view && data.burn_token) {
        await fetch(`/api/transfers/${data.transfer_uuid}/confirm-burn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ burn_token: data.burn_token }),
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
      toast.success("Drop deleted", "Encrypted direct drop permanently deleted.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to burn contact drop.",
      );
    }
  }

  const pendingInviteCount =
    workspace.incomingRequests.length + workspace.outgoingRequests.length;

  const tabItems: TabItem[] = [
    {
      id: "contacts",
      label: "Verified Contacts",
      badge: (
        <Badge variant="neutral" size="sm">
          {workspace.acceptedContacts.length}
        </Badge>
      ),
      content: (
        <ContactsPairingTab
          acceptedContacts={workspace.acceptedContacts}
          busyContactId={busyContactId}
          onToggleVerify={(id, next) => void handleToggleVerify(id, next)}
          onSendDropToContact={(contactUserId) => {
            setSelectedRecipientId(contactUserId);
            setActiveTab("drops");
          }}
          onRevokeContact={(id) => setPendingRevokeContactId(id)}
        />
      ),
    },
    {
      id: "invites",
      label: "Pending Invites",
      badge: (
        <Badge
          variant={pendingInviteCount > 0 ? "warning" : "neutral"}
          size="sm"
        >
          {pendingInviteCount}
        </Badge>
      ),
      content: (
        <PendingInvitesTab
          incomingRequests={workspace.incomingRequests}
          outgoingRequests={workspace.outgoingRequests}
          busyContactId={busyContactId}
          onAcceptRequest={(id) => void handleAcceptRequest(id)}
          onRevokeContact={(id) => setPendingRevokeContactId(id)}
        />
      ),
    },
    {
      id: "drops",
      label: "Direct Drop & Inbox",
      badge: (
        <Badge variant="neutral" size="sm">
          {workspace.incomingDrops.length}
        </Badge>
      ),
      content: (
        <ContactDirectDropCard
          acceptedContacts={workspace.acceptedContacts}
          incomingDrops={workspace.incomingDrops}
          limits={limits}
          nowMs={nowMs}
          effectiveRecipientId={effectiveRecipientId}
          selectedRecipient={selectedRecipient}
          onRecipientChange={setSelectedRecipientId}
          presetId={presetId}
          onPresetChange={setPresetId}
          mode={mode}
          onModeChange={setMode}
          secretText={secretText}
          onSecretTextChange={setSecretText}
          selectedFiles={selectedFiles}
          onSelectedFilesChange={(nextFiles) => {
            setSelectedFiles(nextFiles);
            setErrorMessage(null);
          }}
          canSendDrop={canSendDrop}
          isSendingDrop={isSendingDrop}
          sendProgressLabel={sendProgressLabel}
          sendSuccessMessage={sendSuccessMessage}
          onSendDirectDrop={(e) => void handleSendDirectDrop(e)}
          onValidationError={setErrorMessage}
          keysUnlocked={keysUnlocked}
          canUnlockWithPasskeyPrf={canUnlockWithPasskeyPrf}
          hasKdfSalt={Boolean(workspace.accountKeys?.kdfSalt)}
          unlockPassword={unlockPassword}
          onUnlockPasswordChange={setUnlockPassword}
          isUnlocking={isUnlocking}
          onUnlockPrivateKey={(e) => void handleUnlockPrivateKey(e)}
          onOpenUnlockModal={openUnlockModal}
          onLockKeys={handleLockKeys}
          decryptingDropId={decryptingDropId}
          decryptProgressLabel={decryptProgressLabel}
          decryptedBundle={decryptedBundle}
          previewEntry={previewEntry}
          onPreviewEntryChange={setPreviewEntry}
          onDownloadEntry={handleDownloadEntry}
          onDownloadAllEntries={handleDownloadAllEntries}
          onWipeDecryptedRam={wipeDecryptedRam}
          revealedSecret={revealedSecret}
          showRevealedText={showRevealedText}
          onToggleShowRevealedText={() =>
            setShowRevealedText((prev) => !prev)
          }
          onDismissRevealedSecret={() => {
            setRevealedSecret(null);
            setShowRevealedText(false);
          }}
          onCopyError={setErrorMessage}
          onDecryptDrop={(item) => void handleDecryptDrop(item)}
          onBurnDrop={(id) => setPendingBurnDropId(id)}
        />
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Optional address book"
        title="Contacts"
        description="Connect with other Gateward users to drop encrypted files straight into their account without sharing a link."
      />

      <PageGuide
        storageKey="contacts"
        defaultOpen={workspace.acceptedContacts.length === 0}
        summary="Contacts are completely optional. Use them only when you regularly exchange files with someone who also has a Gateward account."
        steps={[
          {
            title: "Invite by email",
            detail: "Send a connection request to another Gateward user.",
          },
          {
            title: "Verify once (optional)",
            detail: "Compare key fingerprints by phone or in person if you need extra assurance.",
          },
          {
            title: "Drop files directly",
            detail: "Send encrypted files straight into their Contacts inbox without pasting a link.",
          },
        ]}
        compareNote="Sending to clients who do NOT have Gateward accounts? No setup needed:"
        compareLinks={[
          { label: "Send a private link", href: "/app/send" },
          { label: "Request files", href: "/app/dropboxes" },
        ]}
      />

      <Card>
        <CardContent className="space-y-5">
          <div className="rounded-lg border border-border bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted">
                Your public verification fingerprint ({workspace.myEmail})
              </span>
              <CopyButton
                value={workspace.myFingerprint}
                label="Copy Fingerprint"
                copiedLabel="Copied"
                variant="secondary"
                size="sm"
                onError={setErrorMessage}
              />
            </div>
            <p className="mt-2 font-mono text-xs break-all text-accent sm:text-sm">
              {workspace.myFingerprint}
            </p>
          </div>

          <form
            onSubmit={(e) => void handleSendRequest(e)}
            className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-end"
          >
            <Input
              id="contact-email"
              label="Add Contact by Account Email"
              type="email"
              required
              value={requestEmail}
              onChange={(e) => setRequestEmail(e.target.value)}
              placeholder="colleague@company.com"
              wrapperClassName="flex-1"
            />
            <Button
              type="submit"
              variant="primary"
              loading={isSendingRequest}
              disabled={!requestEmail.trim()}
            >
              {isSendingRequest ? "Sending..." : "Send Pairing Request"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {errorMessage && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMessage(null)}>
          {errorMessage}
        </AlertBanner>
      )}

      {statusMessage && (
        <AlertBanner variant="success" onDismiss={() => setStatusMessage(null)}>
          {statusMessage}
        </AlertBanner>
      )}

      <Tabs
        items={tabItems}
        value={activeTab}
        onChange={(nextId) => setActiveTab(nextId as ContactsTabId)}
        ariaLabel="Contacts Workspace Sections"
        wrap
      />

      <ConfirmModal
        isOpen={Boolean(pendingRevokeContactId)}
        onClose={() => {
          if (!confirmBusy) setPendingRevokeContactId(null);
        }}
        eyebrow="Revoke contact"
        title="Revoke contact pairing?"
        description="Removes this verified contact pairing from both accounts. Existing direct drops remain accessible until they expire or are deleted."
        confirmLabel="Revoke pairing"
        loading={confirmBusy}
        loadingLabel="Revoking..."
        onConfirm={async () => {
          if (!pendingRevokeContactId) return;
          setConfirmBusy(true);
          try {
            await handleRevokeContact(pendingRevokeContactId);
            setPendingRevokeContactId(null);
          } finally {
            setConfirmBusy(false);
          }
        }}
      />

      <ConfirmModal
        isOpen={Boolean(pendingBurnDropId)}
        onClose={() => {
          if (!confirmBusy) setPendingBurnDropId(null);
        }}
        eyebrow="Permanent deletion"
        title="Permanently delete this direct drop?"
        description="Immediately deletes the encrypted payload from storage. This cannot be undone."
        confirmLabel="Delete drop"
        loading={confirmBusy}
        loadingLabel="Deleting..."
        onConfirm={async () => {
          if (!pendingBurnDropId) return;
          setConfirmBusy(true);
          try {
            await handleBurnDrop(pendingBurnDropId);
            setPendingBurnDropId(null);
          } finally {
            setConfirmBusy(false);
          }
        }}
      />
    </div>
  );
}
