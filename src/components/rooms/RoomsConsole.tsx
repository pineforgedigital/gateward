"use client";

import { useEffect, useRef, useState } from "react";
import type {
  InitialRoomSummary,
  RoomMemberRecipient,
  RoomOrgOption,
} from "@/app/app/rooms/page";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  RoomWorkspacePanel,
  type DecryptedRoomItemView,
  type OpenedRoomState,
} from "@/components/rooms/RoomWorkspacePanel";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  DownloadIcon,
  EmptyState,
  Input,
  MessageSquareLockIcon,
  SectionHeader,
  Select,
  StatusBadge,
} from "@/components/ui";
import {
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  decodeBase64Url,
  decryptChunk,
  decryptRoomItemMetadata,
  decryptRoomMetadata,
  decryptRoomNote,
  deriveRoomAccessVerifier,
  deriveRoomItemKeys,
  deriveSplitPinKeys,
  encodeBase64Url,
  encodeRoomKey,
  encryptRoomItemMetadata,
  encryptRoomMetadata,
  encryptRoomNote,
  fromBlob,
  generatePinSalt,
  generateRoomKey,
  sanitizeBundleFilename,
  unwrapRoomKeyForMember,
  wrapRoomKeyForMembers,
} from "@/lib/crypto";
import type { PlanTier } from "@/lib/entitlements/plans";
import {
  decryptAccessibleMatterLabels,
  formatMatterOptionLabel,
} from "@/lib/matters/client";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";
import { formatBytes } from "@/lib/transfers/format";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

interface RoomsConsoleProps {
  readonly userId: string;
  readonly selfRecipient: RoomMemberRecipient;
  readonly organizations: readonly RoomOrgOption[];
  readonly initialRooms: readonly InitialRoomSummary[];
  readonly initialMatters?: readonly MatterListItem[];
  readonly initialTemplates?: readonly RequestTemplateItem[];
  readonly policiesSummary?: UserOrgPoliciesSummary;
  readonly initialTemplateId?: string | null;
  readonly initialMatterId?: string | null;
  readonly planTier: PlanTier;
}

interface RawServerRoomItem {
  readonly id: string;
  readonly seq: number;
  readonly author_role: "host" | "guest";
  readonly kind: "note" | "file";
  readonly encrypted_metadata: string;
  readonly encrypted_note: string | null;
  readonly chunk_count: number;
  readonly total_size_bytes: number;
  readonly created_at: string;
}

export function RoomsConsole({
  userId,
  selfRecipient,
  organizations,
  initialRooms,
  initialMatters = [],
  initialTemplates = [],
  policiesSummary,
  initialTemplateId = null,
  initialMatterId = null,
  planTier,
}: RoomsConsoleProps) {
  const { isUnlocked, openUnlockModal, getKek, getPrivateKey } = useVaultKey();

  const matchedInitMatter = initialMatterId
    ? initialMatters.find(
        (m) => m.id === initialMatterId && m.status === "active",
      ) ?? null
    : null;
  const matchedInitTemplate = initialTemplateId
    ? initialTemplates.find((t) => t.id === initialTemplateId) ?? null
    : null;
  const initOrgId = matchedInitMatter
    ? (matchedInitMatter.organization_id ?? "")
    : (matchedInitTemplate?.organization_id ?? "");
  const initPolicy =
    (initOrgId
      ? policiesSummary?.byOrgId[initOrgId]
      : policiesSummary?.personalPolicy) ?? null;
  const initClamped = matchedInitTemplate
    ? clampTemplateDefaultsWithPolicy(matchedInitTemplate, initPolicy)
    : null;

  const [rooms, setRooms] = useState<readonly InitialRoomSummary[]>(initialRooms);
  const [titleInput, setTitleInput] = useState(
    matchedInitTemplate?.name ?? "",
  );
  const [descInput, setDescInput] = useState("");
  const [selectedOrgId, setSelectedOrgId] = useState(initOrgId);
  const [selectedMatterId, setSelectedMatterId] = useState(
    matchedInitMatter?.id ?? "",
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    matchedInitTemplate?.id ?? "",
  );
  const [ttlSeconds, setTtlSeconds] = useState(
    initClamped?.ttlSeconds ??
      (initPolicy?.maxTtlSeconds
        ? Math.min(86_400, initPolicy.maxTtlSeconds)
        : 86_400),
  );
  const [pinRequiredNotice, setPinRequiredNotice] = useState<boolean>(
    Boolean(initClamped?.requirePin || initPolicy?.requirePin),
  );
  const [policyClampedNotice, setPolicyClampedNotice] = useState<string | null>(
    initClamped?.clampedByPolicy
      ? "Organization security policy enforced stricter PIN or TTL limits on this template."
      : null,
  );
  const [decryptedMattersById, setDecryptedMattersById] = useState<
    Record<string, import("@/lib/crypto").MatterMetadataPayload>
  >({});
  const [pinInput, setPinInput] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createdShareUrl, setCreatedShareUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [openedRoom, setOpenedRoom] = useState<OpenedRoomState | null>(null);
  const openedRoomRef = useRef<OpenedRoomState | null>(null);
  const [noteInput, setNoteInput] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isRoomBusy, setIsRoomBusy] = useState(false);

  useEffect(() => {
    openedRoomRef.current = openedRoom;
  }, [openedRoom]);

  useEffect(() => {
    const wipeRoomKeys = () => {
      const current = openedRoomRef.current;
      if (current) {
        current.roomKey.fill(0);
        current.pinKey?.fill(0);
      }
    };
    window.addEventListener("pagehide", wipeRoomKeys);
    return () => {
      window.removeEventListener("pagehide", wipeRoomKeys);
      wipeRoomKeys();
    };
  }, []);

  useEffect(() => {
    if (!isUnlocked || initialMatters.length === 0) return;
    let cancelled = false;
    const kek = getKek();
    (async () => {
      const next = await decryptAccessibleMatterLabels({
        matters: initialMatters,
        userId,
        kek,
        getPrivateKey,
      });
      if (!cancelled) {
        setDecryptedMattersById(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, initialMatters, userId, getKek, getPrivateKey]);

  const effectiveDecryptedMatters = isUnlocked ? decryptedMattersById : {};
  const activePolicy =
    (selectedOrgId
      ? policiesSummary?.byOrgId[selectedOrgId]
      : policiesSummary?.personalPolicy) ?? null;

  function applyRoomTemplate(tplId: string) {
    setSelectedTemplateId(tplId);
    const tpl = initialTemplates.find((t) => t.id === tplId) ?? null;
    if (!tpl) {
      setPolicyClampedNotice(null);
      setPinRequiredNotice(Boolean(activePolicy?.requirePin));
      return;
    }
    const nextOrgId = tpl.organization_id ?? selectedOrgId;
    if (tpl.organization_id && tpl.organization_id !== selectedOrgId) {
      setSelectedOrgId(tpl.organization_id);
      if (selectedMatterId) {
        const cur = initialMatters.find((m) => m.id === selectedMatterId);
        if (cur && (cur.organization_id ?? "") !== tpl.organization_id) {
          setSelectedMatterId("");
        }
      }
    }
    const targetPolicy =
      (nextOrgId
        ? policiesSummary?.byOrgId[nextOrgId]
        : policiesSummary?.personalPolicy) ?? null;
    const clamped = clampTemplateDefaultsWithPolicy(tpl, targetPolicy);
    if (!titleInput.trim()) {
      setTitleInput(tpl.name);
    }
    setTtlSeconds(clamped.ttlSeconds);
    setPinRequiredNotice(clamped.requirePin);
    setPolicyClampedNotice(
      clamped.clampedByPolicy
        ? "Organization security policy tightened PIN or TTL defaults from this template."
        : null,
    );
  }

  function closeWorkspace() {
    if (openedRoom) {
      openedRoom.roomKey.fill(0);
      openedRoom.pinKey?.fill(0);
      setOpenedRoom(null);
      setNoteInput("");
      setSelectedFile(null);
    }
  }

  async function refreshRooms() {
    const res = await fetch("/api/rooms", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { rooms: InitialRoomSummary[] };
      setRooms(data.rooms);
    }
  }

  async function handleCreateRoom(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!titleInput.trim() || isCreating) return;
    setErrorMsg(null);
    setCreatedShareUrl(null);
    setIsCreating(true);

    const roomId = crypto.randomUUID();
    const roomKey = generateRoomKey();
    let pinKeyBytes: Uint8Array<ArrayBuffer> | undefined;

    try {
      const org = organizations.find((o) => o.id === selectedOrgId) ?? null;
      const recipients = org ? org.recipients : [selfRecipient];
      if (recipients.some((r) => !r.publicKey)) {
        throw new Error("Missing X25519 recipient public key.");
      }

      let pinSaltB64: string | undefined;
      let pinAuthVerifierB64: string | undefined;
      if (pinRequiredNotice && pinInput.trim().length < 6) {
        throw new Error(
          "A 2FA PIN (6+ characters) is required by the active template or organization security policy.",
        );
      }
      if (pinInput.trim().length > 0) {
        if (pinInput.trim().length < 6) {
          throw new Error("Room PIN must be at least 6 characters.");
        }
        const pinSalt = generatePinSalt();
        const splitPin = await deriveSplitPinKeys(pinInput.trim(), pinSalt);
        pinSaltB64 = encodeBase64Url(pinSalt);
        pinAuthVerifierB64 = encodeBase64Url(splitPin.pinAuthVerifier);
        pinKeyBytes = splitPin.pinKey;
      }

      const [accessVerifier, encryptedMeta, wrappedEnvelopes] = await Promise.all([
        deriveRoomAccessVerifier(roomKey, roomId, pinKeyBytes),
        encryptRoomMetadata(
          {
            version: 1,
            title: titleInput.trim(),
            ...(descInput.trim() ? { description: descInput.trim() } : {}),
          },
          roomKey,
          roomId,
          pinKeyBytes,
        ),
        wrapRoomKeyForMembers(
          roomKey,
          recipients.map((r) => ({
            userId: r.userId,
            publicKey: decodeBase64Url(r.publicKey),
            keyVersion: r.keyVersion,
          })),
          roomId,
          pinKeyBytes,
        ),
      ]);

      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: roomId,
          ...(org ? { organization_id: org.id } : {}),
          ...(selectedMatterId ? { matter_id: selectedMatterId } : {}),
          encrypted_room_meta: encodeBase64Url(encryptedMeta),
          access_verifier: encodeBase64Url(accessVerifier),
          ttl_seconds: ttlSeconds,
          ...(pinSaltB64 && pinAuthVerifierB64
            ? {
                pin_salt: pinSaltB64,
                pin_auth_verifier: pinAuthVerifierB64,
              }
            : {}),
          recipient_envelopes: wrappedEnvelopes.map((env) => ({
            user_id: env.userId,
            ...(env.keyVersion !== undefined
              ? { recipient_key_version: env.keyVersion }
              : {}),
            ephemeral_public_key: encodeBase64Url(env.ephemeralPublicKey),
            wrapped_room_key: encodeBase64Url(env.wrappedRoomKey),
          })),
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      if (!res.ok) {
        throw new Error(
          payload?.message ?? payload?.error ?? "Failed to create room.",
        );
      }

      const shareUrl = `${window.location.origin}/r/${roomId}#${encodeRoomKey(roomKey)}`;
      setCreatedShareUrl(shareUrl);
      setTitleInput("");
      setDescInput("");
      setPinInput("");
      await refreshRooms();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to create room.",
      );
    } finally {
      roomKey.fill(0);
      pinKeyBytes?.fill(0);
      setIsCreating(false);
    }
  }

  async function handleOpenRoom(room: InitialRoomSummary) {
    setErrorMsg(null);
    if (!isUnlocked) {
      openUnlockModal();
      return;
    }
    if (!room.key_envelope) {
      setErrorMsg(
        "No encrypted key envelope found for your account in this room.",
      );
      return;
    }
    const privKey = getPrivateKey(room.key_envelope.recipient_key_version);
    if (!privKey) {
      openUnlockModal();
      return;
    }

    setIsRoomBusy(true);
    try {
      const unwrapped = await unwrapRoomKeyForMember(
        decodeBase64Url(room.key_envelope.wrapped_room_key),
        decodeBase64Url(room.key_envelope.ephemeral_public_key),
        privKey,
        room.id,
        userId,
      );

      const accessRes = await fetch(`/api/rooms/${room.id}/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!accessRes.ok) {
        const err = (await accessRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Unable to open exchange room.");
      }
      const accessJson = (await accessRes.json()) as {
        room: { encrypted_room_meta: string };
        items: RawServerRoomItem[];
      };

      const meta = await decryptRoomMetadata(
        decodeBase64Url(accessJson.room.encrypted_room_meta),
        unwrapped.roomKey,
        room.id,
        unwrapped.pinKey,
      );

      const decryptedItems: DecryptedRoomItemView[] = [];
      for (const item of accessJson.items) {
        const subkeys = await deriveRoomItemKeys(
          unwrapped.roomKey,
          room.id,
          item.id,
          unwrapped.pinKey,
        );
        const itemMeta = await decryptRoomItemMetadata(
          decodeBase64Url(item.encrypted_metadata),
          subkeys.itemMetaKey,
          room.id,
          item.id,
        );
        let noteText: string | undefined;
        if (item.kind === "note" && item.encrypted_note) {
          noteText = await decryptRoomNote(
            decodeBase64Url(item.encrypted_note),
            subkeys.itemPayloadKey,
            room.id,
            item.id,
          );
        }
        decryptedItems.push({
          id: item.id,
          seq: item.seq,
          authorRole: item.author_role,
          kind: item.kind,
          createdAt: item.created_at,
          noteText,
          filename:
            "filename" in itemMeta && itemMeta.filename
              ? itemMeta.filename
              : item.kind === "file"
                ? `file-${item.id.slice(0, 8)}`
                : undefined,
          originalSizeBytes: itemMeta.originalSizeBytes,
          chunkCount: item.chunk_count,
        });
      }

      if (openedRoom) {
        openedRoom.roomKey.fill(0);
        openedRoom.pinKey?.fill(0);
      }

      setOpenedRoom({
        roomId: room.id,
        title: meta.title,
        description: meta.description,
        roomKey: unwrapped.roomKey,
        pinKey: unwrapped.pinKey,
        items: decryptedItems,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to decrypt room.",
      );
    } finally {
      setIsRoomBusy(false);
    }
  }

  async function handlePostHostNote(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!openedRoom || !noteInput.trim() || isRoomBusy) return;
    setIsRoomBusy(true);
    setErrorMsg(null);
    try {
      const itemId = crypto.randomUUID();
      const subkeys = await deriveRoomItemKeys(
        openedRoom.roomKey,
        openedRoom.roomId,
        itemId,
        openedRoom.pinKey,
      );
      const noteText = noteInput.trim();
      const noteBytes = new TextEncoder().encode(noteText).byteLength;
      const [encMeta, encNote] = await Promise.all([
        encryptRoomItemMetadata(
          { version: 1, kind: "note", originalSizeBytes: noteBytes },
          subkeys.itemMetaKey,
          openedRoom.roomId,
          itemId,
        ),
        encryptRoomNote(
          noteText,
          subkeys.itemPayloadKey,
          openedRoom.roomId,
          itemId,
        ),
      ]);

      const res = await fetch(`/api/rooms/${openedRoom.roomId}/items/note`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: itemId,
          encrypted_metadata: encodeBase64Url(encMeta),
          encrypted_note: encodeBase64Url(encNote),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to post encrypted note.");
      }
      const data = (await res.json()) as { item: RawServerRoomItem };
      setOpenedRoom((prev) =>
        prev
          ? {
              ...prev,
              items: [
                ...prev.items,
                {
                  id: data.item.id,
                  seq: data.item.seq,
                  authorRole: data.item.author_role,
                  kind: "note",
                  createdAt: data.item.created_at,
                  noteText,
                  originalSizeBytes: noteBytes,
                  chunkCount: 0,
                },
              ],
            }
          : prev,
      );
      setNoteInput("");
      await refreshRooms();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to post note.");
    } finally {
      setIsRoomBusy(false);
    }
  }

  async function uploadSingleHostFile(targetFile: File) {
    if (!openedRoom) return;
    const itemId = crypto.randomUUID();
    const chunkCount = calculateChunkCount(
      targetFile.size,
      CHUNK_SIZE_BYTES,
    );
    const initRes = await fetch(
      `/api/rooms/${openedRoom.roomId}/items/init`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: itemId,
          chunk_count: chunkCount,
          total_size_bytes: targetFile.size,
        }),
      },
    );
    if (!initRes.ok) {
      const err = (await initRes.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(
        err?.error ?? "Failed to initialize file item upload.",
      );
    }
    const initData = (await initRes.json()) as { upload_urls: string[] };
    const subkeys = await deriveRoomItemKeys(
      openedRoom.roomKey,
      openedRoom.roomId,
      itemId,
      openedRoom.pinKey,
    );

    await uploadEncryptedChunksParallel({
      source: fromBlob(targetFile),
      payloadKey: subkeys.itemPayloadKey,
      transferUuid: itemId,
      chunkCount,
      uploadUrls: initData.upload_urls,
    });

    const safeFilename = sanitizeBundleFilename(targetFile.name);
    const encMeta = await encryptRoomItemMetadata(
      {
        version: 1,
        kind: "file",
        filename: safeFilename,
        mimeType: targetFile.type || "application/octet-stream",
        originalSizeBytes: targetFile.size,
        chunkCount,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      },
      subkeys.itemMetaKey,
      openedRoom.roomId,
      itemId,
    );

    const completeRes = await fetch(
      `/api/rooms/${openedRoom.roomId}/items/${itemId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_metadata: encodeBase64Url(encMeta) }),
      },
    );
    if (!completeRes.ok) {
      const err = (await completeRes.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(err?.error ?? "Failed to finalize room file upload.");
    }
    const compData = (await completeRes.json()) as {
      item: RawServerRoomItem;
    };
    setOpenedRoom((prev) =>
      prev
        ? {
            ...prev,
            items: [
              ...prev.items,
              {
                id: compData.item.id,
                seq: compData.item.seq,
                authorRole: compData.item.author_role,
                kind: "file",
                createdAt: compData.item.created_at,
                filename: safeFilename,
                originalSizeBytes: targetFile.size,
                chunkCount,
              },
            ],
          }
        : prev,
    );
  }

  async function handleUploadHostFiles(filesToSend: readonly File[]) {
    if (!openedRoom || filesToSend.length === 0 || isRoomBusy) return;
    setIsRoomBusy(true);
    setErrorMsg(null);
    try {
      for (const f of filesToSend) {
        await uploadSingleHostFile(f);
      }
      setSelectedFile(null);
      await refreshRooms();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to upload file.",
      );
    } finally {
      setIsRoomBusy(false);
    }
  }

  async function handleUploadHostFile() {
    if (!selectedFile) return;
    await handleUploadHostFiles([selectedFile]);
  }

  async function handleDownloadRoomFile(item: DecryptedRoomItemView) {
    if (!openedRoom || isRoomBusy) return;
    setIsRoomBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/rooms/${openedRoom.roomId}/items/${item.id}/download`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Unable to fetch file download URLs.");
      }
      const data = (await res.json()) as {
        encrypted_metadata: string;
        download_urls: string[];
      };
      const subkeys = await deriveRoomItemKeys(
        openedRoom.roomKey,
        openedRoom.roomId,
        item.id,
        openedRoom.pinKey,
      );
      const itemMeta = await decryptRoomItemMetadata(
        decodeBase64Url(data.encrypted_metadata),
        subkeys.itemMetaKey,
        openedRoom.roomId,
        item.id,
      );
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (let i = 0; i < data.download_urls.length; i++) {
        const chunkRes = await fetch(data.download_urls[i]!);
        if (!chunkRes.ok) {
          throw new Error(`Failed to fetch encrypted chunk ${i + 1}.`);
        }
        const cipher = new Uint8Array(await chunkRes.arrayBuffer());
        const plain = await decryptChunk({
          ciphertext: cipher,
          payloadKey: subkeys.itemPayloadKey,
          transferUuid: item.id,
          chunkIndex: i,
          isLastChunk: i === data.download_urls.length - 1,
        });
        parts.push(plain);
      }

      const blob = new Blob(parts, {
        type:
          "mimeType" in itemMeta ? itemMeta.mimeType : "application/octet-stream",
      });
      for (const p of parts) p.fill(0);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = item.filename ?? "exchange-file";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to decrypt file.",
      );
    } finally {
      setIsRoomBusy(false);
    }
  }

  async function handleBurnRoom(roomId: string) {
    setErrorMsg(null);
    const res = await fetch(`/api/rooms/${roomId}/burn`, { method: "POST" });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      setErrorMsg(err?.error ?? "Failed to burn exchange room.");
      return;
    }
    if (openedRoom?.roomId === roomId) {
      openedRoom.roomKey.fill(0);
      openedRoom.pinKey?.fill(0);
      setOpenedRoom(null);
    }
    await refreshRooms();
  }

  async function handleDownloadReceipt(roomId: string) {
    setErrorMsg(null);
    const res = await fetch(`/api/rooms/${roomId}/receipt`, {
      cache: "no-store",
    });
    if (!res.ok) {
      setErrorMsg("Unable to fetch Ed25519 room receipt.");
      return;
    }
    const jsonText = await res.text();
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `gateward-room-receipt-${roomId}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow={`Ephemeral Client Exchange Rooms · Plan: ${planTier}`}
        title="Zero-Knowledge Client Exchange Rooms"
        description="Create auto-expiring bi-directional workspace rooms (/r/[id]#key) for clients to exchange encrypted notes and files without creating accounts."
      />

      {errorMsg && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMsg(null)}>
          {errorMsg}
        </AlertBanner>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Create Ephemeral Exchange Room</CardTitle>
          <CardDescription>
            Generates a 256-bit room key locally and wraps it to your X25519
            identity envelope.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {policyClampedNotice && (
            <AlertBanner variant="info">{policyClampedNotice}</AlertBanner>
          )}
          <form onSubmit={(e) => void handleCreateRoom(e)} className="space-y-4">
            {(initialTemplates.length > 0 || initialMatters.length > 0) && (
              <div className="grid gap-4 sm:grid-cols-2">
                {initialTemplates.length > 0 && (
                  <Select
                    id="room-template"
                    label="Apply Request Template (Optional)"
                    value={selectedTemplateId}
                    onChange={(e) => applyRoomTemplate(e.target.value)}
                  >
                    <option value="">No template (custom room)</option>
                    {initialTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                        {tpl.organization_name
                          ? ` (${tpl.organization_name})`
                          : ""}
                      </option>
                    ))}
                  </Select>
                )}

                {initialMatters.length > 0 && (
                  <Select
                    id="room-matter"
                    label="Attach to Client Matter (Optional)"
                    value={selectedMatterId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedMatterId(nextId);
                      const m = initialMatters.find((x) => x.id === nextId);
                      if (m && (m.organization_id ?? "") !== selectedOrgId) {
                        setSelectedOrgId(m.organization_id ?? "");
                      }
                    }}
                  >
                    <option value="">Standalone Exchange Room (No Matter)</option>
                    {initialMatters
                      .filter(
                        (m) =>
                          m.status === "active" &&
                          (m.organization_id ?? "") === selectedOrgId,
                      )
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {formatMatterOptionLabel(m, effectiveDecryptedMatters)}
                        </option>
                      ))}
                  </Select>
                )}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="room-title"
                label="Encrypted Room Title"
                required
                maxLength={120}
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="2026 Tax Audit Docs"
              />

              <Select
                id="room-org"
                label="Scope (Personal or Team)"
                value={selectedOrgId}
                onChange={(e) => {
                  const nextOrgId = e.target.value;
                  setSelectedOrgId(nextOrgId);
                  if (selectedMatterId) {
                    const m = initialMatters.find(
                      (x) => x.id === selectedMatterId,
                    );
                    if (m && (m.organization_id ?? "") !== nextOrgId) {
                      setSelectedMatterId("");
                    }
                  }
                  const nextPol =
                    (nextOrgId
                      ? policiesSummary?.byOrgId[nextOrgId]
                      : policiesSummary?.personalPolicy) ?? null;
                  if (nextPol?.requirePin) {
                    setPinRequiredNotice(true);
                  }
                  if (
                    nextPol?.maxTtlSeconds &&
                    ttlSeconds > nextPol.maxTtlSeconds
                  ) {
                    setTtlSeconds(nextPol.maxTtlSeconds);
                    setPolicyClampedNotice(
                      "Organization security policy capped room expiration lifetime.",
                    );
                  }
                }}
              >
                <option value="">Personal Exchange Room</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    Team: {org.name} ({org.recipients.length} members)
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Select
                id="room-ttl"
                label="Expiration Window"
                value={ttlSeconds}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
              >
                <option value={3600}>1 hour</option>
                <option value={86_400}>24 hours</option>
                <option value={259_200}>3 days (Pro/Team)</option>
                <option value={604_800}>7 days (Pro/Team)</option>
              </Select>

              <Input
                id="room-pin"
                label={
                  pinRequiredNotice
                    ? "Required 2FA PIN (6+ chars)"
                    : "Optional 2FA PIN (6+ chars)"
                }
                type="password"
                required={pinRequiredNotice}
                minLength={pinRequiredNotice ? 6 : undefined}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder={pinRequiredNotice ? "Required (6+ chars)" : "Optional"}
              />

              <Input
                id="room-desc"
                label="Description (Optional)"
                type="text"
                maxLength={500}
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                placeholder="Encrypted client instructions"
              />
            </div>

            <Button type="submit" variant="primary" loading={isCreating}>
              {isCreating
                ? "Encrypting & Creating Room..."
                : "Create Zero-Knowledge Room"}
            </Button>
          </form>

          {createdShareUrl && (
            <AlertBanner
              variant="success"
              title="Room Created — Share guest portal link (#key never sent to server)"
              action={
                <CopyButton
                  value={createdShareUrl}
                  label="Copy Room Link"
                  copiedLabel="Link Copied"
                  sensitive
                  autoClearSeconds={30}
                  onError={setErrorMsg}
                />
              }
            >
              <span className="break-all font-mono">{createdShareUrl}</span>
            </AlertBanner>
          )}
        </CardContent>
      </Card>

      {openedRoom && (
        <RoomWorkspacePanel
          openedRoom={openedRoom}
          noteInput={noteInput}
          onNoteInputChange={setNoteInput}
          selectedFile={selectedFile}
          onSelectedFileChange={setSelectedFile}
          isRoomBusy={isRoomBusy}
          onPostNote={(e) => void handlePostHostNote(e)}
          onUploadFile={() => void handleUploadHostFile()}
          onUploadCapturedFiles={(files) => void handleUploadHostFiles(files)}
          onDownloadFile={(item) => void handleDownloadRoomFile(item)}
          onCloseWorkspace={closeWorkspace}
          onBurnRoom={(id) => void handleBurnRoom(id)}
        />
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-fg-secondary">
            Your Exchange Rooms ({rooms.length})
          </h2>
        </div>

        {rooms.length === 0 ? (
          <EmptyState
            icon={<MessageSquareLockIcon className="h-5 w-5" />}
            title="No exchange rooms yet"
            description="Create a room above to collaborate securely with clients via encrypted notes and files."
          />
        ) : (
          <div className="space-y-2.5">
            {rooms.map((room) => (
              <Card key={room.id}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        status={
                          room.live_status === "burned"
                            ? "burned"
                            : room.live_status === "expired"
                              ? "expired"
                              : "active"
                        }
                        label={room.live_status}
                      />
                      <span className="font-mono text-fg">{room.id}</span>
                      {room.pin_required && (
                        <Badge variant="warning" size="sm">
                          PIN
                        </Badge>
                      )}
                      {room.organization_name && (
                        <Badge variant="info" size="sm">
                          {room.organization_name}
                        </Badge>
                      )}
                    </div>
                    <p className="font-mono text-muted">
                      Items: {room.item_count}/{room.max_items} · Storage:{" "}
                      {formatBytes(room.used_bytes)}/
                      {formatBytes(room.max_total_bytes)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {room.live_status === "active" && (
                      <>
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={isRoomBusy}
                          onClick={() => void handleOpenRoom(room)}
                        >
                          Open Vault Room
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => void handleBurnRoom(room.id)}
                        >
                          Burn
                        </Button>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleDownloadReceipt(room.id)}
                      leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                    >
                      Ed25519 Receipt
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
