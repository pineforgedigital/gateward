"use client";

import { useEffect, useRef, useState } from "react";
import type {
  InitialRoomSummary,
  RoomMemberRecipient,
  RoomOrgOption,
} from "@/app/app/rooms/page";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { CreateRoomCard } from "@/components/rooms/CreateRoomCard";
import { RoomsListPanel } from "@/components/rooms/RoomsListPanel";
import {
  RoomWorkspacePanel,
  type DecryptedRoomItemView,
  type OpenedRoomState,
} from "@/components/rooms/RoomWorkspacePanel";
import {
  AlertBanner,
  Button,
  ConfirmModal,
  HelpTip,
  PageGuide,
  PlusIcon,
  SectionHeader,
  useToast,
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
  wrapContentPinKey,
  wrapRoomKeyForMembers,
} from "@/lib/crypto";
import { PLAN_CATALOG, type PlanTier } from "@/lib/entitlements/plans";
import { decryptAccessibleMatterLabels } from "@/lib/matters/client";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import {
  clampTemplateDefaultsWithPolicy,
  type RequestTemplateItem,
} from "@/lib/templates/validation";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";
import { buildStoreZip, type StoreZipEntry } from "@/lib/transfers/zip";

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
  const toast = useToast();
  const { isUnlocked, openUnlockModal, getKek, getPrivateKey } = useVaultKey();
  const planMaxTtlSeconds = PLAN_CATALOG[planTier].maxTtlSeconds;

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
  const [showCreateForm, setShowCreateForm] = useState(
    () =>
      initialRooms.length === 0 ||
      Boolean(initialTemplateId) ||
      Boolean(initialMatterId),
  );
  const [pendingBurnRoomId, setPendingBurnRoomId] = useState<string | null>(
    null,
  );
  const [isBurnConfirmBusy, setIsBurnConfirmBusy] = useState(false);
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
  const [decryptedRoomsById, setDecryptedRoomsById] = useState<
    Record<string, { title: string; description?: string }>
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
  const [zipProgressLabel, setZipProgressLabel] = useState<string | null>(null);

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

  useEffect(() => {
    if (!isUnlocked || rooms.length === 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const next: Record<string, { title: string; description?: string }> = {};
        for (const room of rooms) {
        if (cancelled) return;
        if (!room.encrypted_room_meta || !room.key_envelope) continue;
        const privKey =
          getPrivateKey(room.key_envelope.recipient_key_version) ??
          getPrivateKey();
        if (!privKey) continue;
        let unwrapped:
          | Awaited<ReturnType<typeof unwrapRoomKeyForMember>>
          | undefined;
        try {
          unwrapped = await unwrapRoomKeyForMember(
            decodeBase64Url(room.key_envelope.wrapped_room_key),
            decodeBase64Url(room.key_envelope.ephemeral_public_key),
            privKey,
            room.id,
            userId,
          );
          const meta = await decryptRoomMetadata(
            decodeBase64Url(room.encrypted_room_meta),
            unwrapped.roomKey,
            room.id,
            unwrapped.pinKey,
          );
          next[room.id] = {
            title: meta.title,
            description: meta.description,
          };
        } catch {
          // Skip rooms whose envelope cannot be unwrapped with current key set
        } finally {
          unwrapped?.roomKey.fill(0);
          unwrapped?.pinKey?.fill(0);
        }
      }
        if (!cancelled) {
          setDecryptedRoomsById(next);
        }
      } catch {
        // Ignore transient decryption errors across room metadata refresh.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, rooms, userId, getPrivateKey]);

  const effectiveDecryptedRooms = isUnlocked ? decryptedRoomsById : {};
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
        throw new Error("Missing recipient encryption key.");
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
      toast.success(
        "Client Room created",
        "Private room link ready to copy and share.",
      );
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
    let unwrapped: Awaited<ReturnType<typeof unwrapRoomKeyForMember>> | null =
      null;
    try {
      unwrapped = await unwrapRoomKeyForMember(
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
        room: {
          encrypted_room_meta: string;
          guest_uploads_paused?: boolean;
          pin_required?: boolean;
        };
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
        guestUploadsPaused: Boolean(
          accessJson.room.guest_uploads_paused ?? room.guest_uploads_paused,
        ),
        pinRequired: Boolean(accessJson.room.pin_required ?? room.pin_required),
        maxTotalBytes: Number(room.max_total_bytes),
        roomKey: unwrapped.roomKey,
        pinKey: unwrapped.pinKey,
        items: decryptedItems,
      });
    } catch (err) {
      unwrapped?.roomKey.fill(0);
      unwrapped?.pinKey?.fill(0);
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

  async function decryptRoomFileBytes(
    room: OpenedRoomState,
    item: DecryptedRoomItemView,
  ): Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    mimeType: string;
    filename: string;
  }> {
    const res = await fetch(
      `/api/rooms/${room.roomId}/items/${item.id}/download`,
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
      room.roomKey,
      room.roomId,
      item.id,
      room.pinKey,
    );
    const itemMeta = await decryptRoomItemMetadata(
      decodeBase64Url(data.encrypted_metadata),
      subkeys.itemMetaKey,
      room.roomId,
      item.id,
    );
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let totalBytes = 0;
    try {
      for (let i = 0; i < data.download_urls.length; i++) {
        const chunkRes = await fetch(data.download_urls[i]!);
        if (!chunkRes.ok) {
          throw new Error(`Failed to fetch encrypted chunk ${i + 1}.`);
        }
        const cipher = new Uint8Array(await chunkRes.arrayBuffer());
        let plain: Uint8Array<ArrayBuffer>;
        try {
          plain = await decryptChunk({
            ciphertext: cipher,
            payloadKey: subkeys.itemPayloadKey,
            transferUuid: item.id,
            chunkIndex: i,
            isLastChunk: i === data.download_urls.length - 1,
          });
        } finally {
          cipher.fill(0);
        }
        parts.push(plain);
        totalBytes += plain.byteLength;
      }

      const combined = new Uint8Array(new ArrayBuffer(totalBytes));
      let offset = 0;
      for (const part of parts) {
        combined.set(part, offset);
        offset += part.byteLength;
      }

      return {
        bytes: combined,
        mimeType:
          "mimeType" in itemMeta ? itemMeta.mimeType : "application/octet-stream",
        filename:
          ("filename" in itemMeta && itemMeta.filename) ||
          item.filename ||
          "exchange-file",
      };
    } finally {
      for (const p of parts) p.fill(0);
    }
  }

  async function handleDownloadRoomFile(item: DecryptedRoomItemView) {
    if (!openedRoom || isRoomBusy) return;
    setIsRoomBusy(true);
    setErrorMsg(null);
    let decryptedBytes: Uint8Array<ArrayBuffer> | null = null;
    try {
      const decrypted = await decryptRoomFileBytes(openedRoom, item);
      decryptedBytes = decrypted.bytes;
      const blob = new Blob([decrypted.bytes], { type: decrypted.mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = decrypted.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to decrypt file.",
      );
    } finally {
      decryptedBytes?.fill(0);
      setIsRoomBusy(false);
    }
  }

  async function handleDownloadAllFilesZip() {
    if (!openedRoom || isRoomBusy) return;
    const fileItems = openedRoom.items.filter((item) => item.kind === "file");
    if (fileItems.length === 0) return;

    setIsRoomBusy(true);
    setErrorMsg(null);
    const entries: StoreZipEntry[] = [];
    let zipBytes: Uint8Array<ArrayBuffer> | null = null;
    try {
      for (let i = 0; i < fileItems.length; i++) {
        const item = fileItems[i]!;
        setZipProgressLabel(
          `Decrypting file ${i + 1} of ${fileItems.length}...`,
        );
        const decrypted = await decryptRoomFileBytes(openedRoom, item);
        entries.push({
          name: decrypted.filename,
          data: decrypted.bytes,
          modifiedAt: new Date(item.createdAt),
        });
      }
      setZipProgressLabel("Packaging ZIP locally...");
      zipBytes = buildStoreZip(entries);
      const blob = new Blob([zipBytes], { type: "application/zip" });
      const slug =
        openedRoom.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || `room-${openedRoom.roomId.slice(0, 8)}`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${slug}-files.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(
        "ZIP downloaded",
        `Packaged ${fileItems.length} ${fileItems.length === 1 ? "file" : "files"} locally in your browser.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Failed to package Client Room files into ZIP.",
      );
    } finally {
      for (const entry of entries) {
        entry.data.fill(0);
      }
      zipBytes?.fill(0);
      setZipProgressLabel(null);
      setIsRoomBusy(false);
    }
  }

  async function handleToggleGuestUploadsPaused(
    roomId: string,
    paused: boolean,
  ) {
    setIsRoomBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/rooms/${roomId}/controls`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guest_uploads_paused: paused }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        guest_uploads_paused?: boolean;
      } | null;
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Unable to update room upload state.");
      }

      const nextPaused = Boolean(json.guest_uploads_paused ?? paused);
      setOpenedRoom((prev) =>
        prev && prev.roomId === roomId
          ? { ...prev, guestUploadsPaused: nextPaused }
          : prev,
      );
      setRooms((prev) =>
        prev.map((r) =>
          r.id === roomId ? { ...r, guest_uploads_paused: nextPaused } : r,
        ),
      );
      toast.info(
        nextPaused ? "Guest uploads paused" : "Guest uploads resumed",
        nextPaused
          ? "Guests can still read existing items but cannot upload new ones."
          : "Guests can upload files and post notes again.",
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to update room controls.",
      );
    } finally {
      setIsRoomBusy(false);
    }
  }

  async function handleRotateRoomPin(roomId: string, newPin: string) {
    if (!openedRoom || openedRoom.roomId !== roomId) return;
    setErrorMsg(null);
    const newSalt = generatePinSalt();
    const split = await deriveSplitPinKeys(newPin, newSalt);
    let accessVerifier: Uint8Array<ArrayBuffer> | null = null;
    let wrappedPin: Uint8Array<ArrayBuffer> | null = null;

    try {
      const pinKeyMode = openedRoom.pinKey ? "wrapped_ikm" : "gate_only";
      if (openedRoom.pinKey) {
        wrappedPin = await wrapContentPinKey(
          openedRoom.roomKey,
          split.pinKey,
          openedRoom.pinKey,
          roomId,
        );
      }
      accessVerifier = await deriveRoomAccessVerifier(
        openedRoom.roomKey,
        roomId,
        split.pinKey,
      );

      const res = await fetch(`/api/rooms/${roomId}/controls`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rotate_pin: {
            pin_salt: encodeBase64Url(newSalt),
            pin_auth_verifier: encodeBase64Url(split.pinAuthVerifier),
            access_verifier: encodeBase64Url(accessVerifier),
            pin_key_mode: pinKeyMode,
            wrapped_content_pin_key: wrappedPin
              ? encodeBase64Url(wrappedPin)
              : null,
          },
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Unable to rotate room passcode.");
      }

      setOpenedRoom((prev) =>
        prev && prev.roomId === roomId ? { ...prev, pinRequired: true } : prev,
      );
      toast.success(
        "Passcode updated",
        "Previous guest sessions were signed out cleanly.",
      );
      await refreshRooms();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to rotate room passcode.",
      );
      throw err;
    } finally {
      split.pinAuthVerifier.fill(0);
      split.pinKey.fill(0);
      accessVerifier?.fill(0);
      wrappedPin?.fill(0);
    }
  }

  async function handleBurnRoom(roomId: string) {
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/rooms/${roomId}/burn`, { method: "POST" });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setErrorMsg(err?.error ?? "Failed to close and burn Client Room.");
        return;
      }
      if (openedRoom?.roomId === roomId) {
        openedRoom.roomKey.fill(0);
        openedRoom.pinKey?.fill(0);
        setOpenedRoom(null);
      }
      toast.success(
        "Client Room deleted",
        "Room closed and all notes and encrypted files were permanently removed.",
      );
      await refreshRooms();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to close and burn Client Room.",
      );
    }
  }

  async function handleDownloadReceipt(roomId: string) {
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/rooms/${roomId}/receipt`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setErrorMsg("Unable to fetch signed room receipt.");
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
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Unable to fetch signed room receipt.",
      );
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Two-way collaboration"
        title="Client Rooms"
        titleAddon={
          <HelpTip
            label="About Client Rooms"
            text="Client Rooms are temporary two-way encrypted spaces where you and a client can share notes and files without creating accounts."
          />
        }
        description="Open auto-expiring shared spaces where clients can exchange notes and files without creating an account."
        actions={
          <Button
            type="button"
            data-tour-target={showCreateForm ? undefined : "page-rooms"}
            variant={showCreateForm ? "secondary" : "primary"}
            size="sm"
            onClick={() => setShowCreateForm((prev) => !prev)}
            leftIcon={
              showCreateForm ? undefined : <PlusIcon className="h-3.5 w-3.5" />
            }
          >
            {showCreateForm ? "Hide form" : "New Client Room"}
          </Button>
        }
      />

      <PageGuide
        storageKey="rooms"
        defaultOpen={rooms.length === 0}
        summary="A Client Room is a temporary two-way encrypted workspace you share WITH a client. Both sides can trade notes and files until you close and permanently delete the room."
        steps={[
          {
            title: "Create a room",
            detail: "Set a room title, auto-delete timer, and optional passcode.",
          },
          {
            title: "Invite your client",
            detail: "Send the private room link — clients join without creating an account.",
          },
          {
            title: "Close & delete when done",
            detail: "Destroy all messages and files at once and download a signed receipt.",
          },
        ]}
        compareNote="Difference from Client Folders: clients join Client Rooms. Client Folders are private internal organizers only your team sees."
        compareLinks={[
          { label: "View Client Folders", href: "/app/matters" },
          { label: "One-way File Requests", href: "/app/dropboxes" },
        ]}
      />

      {errorMsg && (
        <AlertBanner variant="danger" onDismiss={() => setErrorMsg(null)}>
          {errorMsg}
        </AlertBanner>
      )}

      {showCreateForm && (
        <div
          data-tour-target="page-rooms"
          className="gw-animate-panel rounded-xl"
        >
          <CreateRoomCard
        titleInput={titleInput}
        onTitleChange={setTitleInput}
        descInput={descInput}
        onDescChange={setDescInput}
        selectedOrgId={selectedOrgId}
        onOrgChange={(nextOrgId) => {
          setSelectedOrgId(nextOrgId);
          if (selectedMatterId) {
            const m = initialMatters.find((x) => x.id === selectedMatterId);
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
          if (nextPol?.maxTtlSeconds && ttlSeconds > nextPol.maxTtlSeconds) {
            setTtlSeconds(nextPol.maxTtlSeconds);
            setPolicyClampedNotice(
              "Organization security policy capped room expiration lifetime.",
            );
          }
        }}
        organizations={organizations}
        selectedMatterId={selectedMatterId}
        onMatterChange={(nextId) => {
          setSelectedMatterId(nextId);
          const m = initialMatters.find((x) => x.id === nextId);
          if (m && (m.organization_id ?? "") !== selectedOrgId) {
            setSelectedOrgId(m.organization_id ?? "");
          }
        }}
        initialMatters={initialMatters}
        effectiveDecryptedMatters={effectiveDecryptedMatters}
        initialTemplates={initialTemplates}
        selectedTemplateId={selectedTemplateId}
        onApplyTemplate={applyRoomTemplate}
        ttlSeconds={ttlSeconds}
        onTtlChange={setTtlSeconds}
        maxPolicyTtlSeconds={activePolicy?.maxTtlSeconds ?? null}
        maxPlanTtlSeconds={planMaxTtlSeconds}
        pinRequiredNotice={pinRequiredNotice}
        pinInput={pinInput}
        onPinChange={setPinInput}
        policyClampedNotice={policyClampedNotice}
        isCreating={isCreating}
        createdShareUrl={createdShareUrl}
        onCopyError={setErrorMsg}
        onSubmit={(e) => void handleCreateRoom(e)}
      />
        </div>
      )}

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
          onDownloadAllFilesZip={() => void handleDownloadAllFilesZip()}
          zipProgressLabel={zipProgressLabel}
          onToggleGuestUploadsPaused={(id, paused) =>
            void handleToggleGuestUploadsPaused(id, paused)
          }
          onRotateRoomPin={handleRotateRoomPin}
          onCloseWorkspace={closeWorkspace}
          onBurnRoom={(id) => setPendingBurnRoomId(id)}
        />
      )}

      <RoomsListPanel
        rooms={rooms}
        decryptedRoomsById={effectiveDecryptedRooms}
        isUnlocked={isUnlocked}
        onOpenUnlockModal={openUnlockModal}
        isRoomBusy={isRoomBusy}
        onOpenRoom={(room) => void handleOpenRoom(room)}
        onBurnRoom={(id) => setPendingBurnRoomId(id)}
        onDownloadReceipt={(id) => void handleDownloadReceipt(id)}
      />

      <ConfirmModal
        isOpen={Boolean(pendingBurnRoomId)}
        onClose={() => {
          if (!isBurnConfirmBusy) setPendingBurnRoomId(null);
        }}
        eyebrow="Close & burn Client Room"
        title="Permanently close and delete this Client Room?"
        description="This immediately closes the guest link and permanently deletes every note and encrypted file inside the room. This cannot be undone."
        confirmLabel="Close & burn room"
        loading={isBurnConfirmBusy}
        loadingLabel="Deleting room..."
        onConfirm={async () => {
          if (!pendingBurnRoomId) return;
          setIsBurnConfirmBusy(true);
          try {
            await handleBurnRoom(pendingBurnRoomId);
            setPendingBurnRoomId(null);
          } finally {
            setIsBurnConfirmBusy(false);
          }
        }}
      />
    </div>
  );
}
