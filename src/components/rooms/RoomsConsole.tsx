"use client";

import { useState } from "react";
import type {
  InitialRoomSummary,
  RoomMemberRecipient,
  RoomOrgOption,
} from "@/app/app/rooms/page";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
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
import { formatBytes } from "@/lib/transfers/format";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

interface RoomsConsoleProps {
  readonly userId: string;
  readonly selfRecipient: RoomMemberRecipient;
  readonly organizations: readonly RoomOrgOption[];
  readonly initialRooms: readonly InitialRoomSummary[];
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

interface DecryptedRoomItemView {
  readonly id: string;
  readonly seq: number;
  readonly authorRole: "host" | "guest";
  readonly kind: "note" | "file";
  readonly createdAt: string;
  readonly noteText?: string;
  readonly filename?: string;
  readonly originalSizeBytes: number;
  readonly chunkCount: number;
}

interface OpenedRoomState {
  readonly roomId: string;
  readonly title: string;
  readonly description?: string;
  readonly roomKey: Uint8Array<ArrayBuffer>;
  readonly pinKey?: Uint8Array<ArrayBuffer>;
  readonly items: readonly DecryptedRoomItemView[];
}

export function RoomsConsole({
  userId,
  selfRecipient,
  organizations,
  initialRooms,
  planTier,
}: RoomsConsoleProps) {
  const { isUnlocked, openUnlockModal, getPrivateKey } = useVaultKey();

  const [rooms, setRooms] = useState<readonly InitialRoomSummary[]>(initialRooms);
  const [titleInput, setTitleInput] = useState("");
  const [descInput, setDescInput] = useState("");
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState(86_400);
  const [pinInput, setPinInput] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createdShareUrl, setCreatedShareUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [openedRoom, setOpenedRoom] = useState<OpenedRoomState | null>(null);
  const [noteInput, setNoteInput] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isRoomBusy, setIsRoomBusy] = useState(false);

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
        throw new Error(payload?.message ?? payload?.error ?? "Failed to create room.");
      }

      const shareUrl = `${window.location.origin}/r/${roomId}#${encodeRoomKey(roomKey)}`;
      setCreatedShareUrl(shareUrl);
      setTitleInput("");
      setDescInput("");
      setPinInput("");
      await refreshRooms();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create room.");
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
      setErrorMsg("No encrypted key envelope found for your account in this room.");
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

      setOpenedRoom({
        roomId: room.id,
        title: meta.title,
        description: meta.description,
        roomKey: unwrapped.roomKey,
        pinKey: unwrapped.pinKey,
        items: decryptedItems,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to decrypt room.");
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

  async function handleUploadHostFile() {
    if (!openedRoom || !selectedFile || isRoomBusy) return;
    setIsRoomBusy(true);
    setErrorMsg(null);
    try {
      const itemId = crypto.randomUUID();
      const chunkCount = calculateChunkCount(selectedFile.size, CHUNK_SIZE_BYTES);
      const initRes = await fetch(`/api/rooms/${openedRoom.roomId}/items/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: itemId,
          chunk_count: chunkCount,
          total_size_bytes: selectedFile.size,
        }),
      });
      if (!initRes.ok) {
        const err = (await initRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to initialize file item upload.");
      }
      const initData = (await initRes.json()) as { upload_urls: string[] };
      const subkeys = await deriveRoomItemKeys(
        openedRoom.roomKey,
        openedRoom.roomId,
        itemId,
        openedRoom.pinKey,
      );

      await uploadEncryptedChunksParallel({
        source: fromBlob(selectedFile),
        payloadKey: subkeys.itemPayloadKey,
        transferUuid: itemId,
        chunkCount,
        uploadUrls: initData.upload_urls,
      });

      const safeFilename = sanitizeBundleFilename(selectedFile.name);
      const encMeta = await encryptRoomItemMetadata(
        {
          version: 1,
          kind: "file",
          filename: safeFilename,
          mimeType: selectedFile.type || "application/octet-stream",
          originalSizeBytes: selectedFile.size,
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
      const compData = (await completeRes.json()) as { item: RawServerRoomItem };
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
                  originalSizeBytes: selectedFile.size,
                  chunkCount,
                },
              ],
            }
          : prev,
      );
      setSelectedFile(null);
      await refreshRooms();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to upload file.");
    } finally {
      setIsRoomBusy(false);
    }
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
      setErrorMsg(err instanceof Error ? err.message : "Failed to decrypt file.");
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
      <div className="border-b border-border pb-5">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Ephemeral Client Exchange Rooms · Plan: {planTier}
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-zinc-50">
          Zero-Knowledge Client Exchange Rooms
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Create auto-expiring bi-directional workspace rooms (`/r/[id]#key`) for
          clients to exchange encrypted notes and files without creating accounts.
        </p>
      </div>

      {errorMsg && (
        <p
          role="alert"
          className="rounded-md border border-danger/50 bg-danger/10 p-3 text-xs text-rose-200"
        >
          {errorMsg}
        </p>
      )}

      <form
        onSubmit={handleCreateRoom}
        className="space-y-4 rounded-lg border border-border bg-surface p-5"
      >
        <h2 className="text-sm font-semibold text-zinc-100">
          Create Ephemeral Exchange Room
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="room-title"
              className="block font-mono text-xs text-muted uppercase"
            >
              Encrypted Room Title
            </label>
            <input
              id="room-title"
              type="text"
              required
              maxLength={120}
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="2026 Tax Audit Docs"
              className="mt-1 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="room-org"
              className="block font-mono text-xs text-muted uppercase"
            >
              Scope (Personal or Team)
            </label>
            <select
              id="room-org"
              value={selectedOrgId}
              onChange={(e) => setSelectedOrgId(e.target.value)}
              className="mt-1 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            >
              <option value="">Personal Exchange Room</option>
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  Team: {org.name} ({org.recipients.length} members)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <label
              htmlFor="room-ttl"
              className="block font-mono text-xs text-muted uppercase"
            >
              Expiration Window
            </label>
            <select
              id="room-ttl"
              value={ttlSeconds}
              onChange={(e) => setTtlSeconds(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            >
              <option value={3600}>1 hour</option>
              <option value={86_400}>24 hours</option>
              <option value={259_200}>3 days (Pro/Team)</option>
              <option value={604_800}>7 days (Pro/Team)</option>
            </select>
          </div>

          <div className="sm:col-span-1">
            <label
              htmlFor="room-pin"
              className="block font-mono text-xs text-muted uppercase"
            >
              Optional 2FA PIN (6+ chars)
            </label>
            <input
              id="room-pin"
              type="password"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Optional"
              className="mt-1 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            />
          </div>

          <div className="sm:col-span-1">
            <label
              htmlFor="room-desc"
              className="block font-mono text-xs text-muted uppercase"
            >
              Description (Optional)
            </label>
            <input
              id="room-desc"
              type="text"
              maxLength={500}
              value={descInput}
              onChange={(e) => setDescInput(e.target.value)}
              placeholder="Encrypted client instructions"
              className="mt-1 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isCreating}
          className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {isCreating ? "Encrypting & Creating Room..." : "Create Zero-Knowledge Room"}
        </button>

        {createdShareUrl && (
          <div className="rounded-md border border-accent/40 bg-accent/10 p-3 text-xs text-emerald-200">
            <p className="font-semibold">
              Room Created — Copy guest portal link (`#key` never sent to server):
            </p>
            <p className="mt-1 break-all font-mono">{createdShareUrl}</p>
          </div>
        )}
      </form>

      {openedRoom && (
        <section className="space-y-4 rounded-lg border border-accent/40 bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <p className="font-mono text-xs text-accent uppercase">
                Unlocked Room · {openedRoom.roomId}
              </p>
              <h2 className="text-lg font-semibold text-zinc-50">
                {openedRoom.title}
              </h2>
              {openedRoom.description && (
                <p className="text-xs text-zinc-400">{openedRoom.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                void handleBurnRoom(openedRoom.roomId)
              }
              className="rounded-md border border-danger/50 bg-danger/10 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-danger/20"
            >
              Burn & Shred Room
            </button>
          </div>

          <div className="space-y-2">
            {openedRoom.items.length === 0 ? (
              <p className="text-xs text-muted">No encrypted items posted yet.</p>
            ) : (
              openedRoom.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-canvas p-3 text-xs"
                >
                  <div className="space-y-1">
                    <span className="font-mono text-[11px] text-accent uppercase">
                      {item.authorRole} · {item.kind} ·{" "}
                      {formatBytes(item.originalSizeBytes)}
                    </span>
                    {item.kind === "note" ? (
                      <p className="whitespace-pre-wrap text-zinc-100">
                        {item.noteText}
                      </p>
                    ) : (
                      <p className="font-mono text-zinc-100">{item.filename}</p>
                    )}
                  </div>
                  {item.kind === "file" && (
                    <button
                      type="button"
                      disabled={isRoomBusy}
                      onClick={() => void handleDownloadRoomFile(item)}
                      className="rounded border border-border bg-elevated px-3 py-1 font-mono text-xs text-zinc-100 hover:border-accent"
                    >
                      Decrypt & Download
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handlePostHostNote} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Write encrypted host reply..."
              className="min-w-60 flex-1 rounded-md border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              disabled={isRoomBusy || !noteInput.trim()}
              className="rounded-md bg-accent px-3 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-40"
            >
              Send Note
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
            <input
              type="file"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="text-xs text-zinc-300"
            />
            <button
              type="button"
              disabled={isRoomBusy || !selectedFile}
              onClick={() => void handleUploadHostFile()}
              className="rounded-md border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-100 hover:border-accent disabled:opacity-40"
            >
              Encrypt & Upload File
            </button>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-zinc-200">
          Your Exchange Rooms ({rooms.length})
        </h2>
        {rooms.map((room) => (
          <div
            key={room.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4 text-xs"
          >
            <div className="space-y-1">
              <p className="font-mono text-zinc-100">
                {room.id} ·{" "}
                <span className="text-accent uppercase">{room.live_status}</span>
                {room.pin_required ? " · PIN" : ""}
                {room.organization_name ? ` · ${room.organization_name}` : ""}
              </p>
              <p className="text-muted">
                Items: {room.item_count}/{room.max_items} · Storage:{" "}
                {formatBytes(room.used_bytes)}/{formatBytes(room.max_total_bytes)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {room.live_status === "active" && (
                <>
                  <button
                    type="button"
                    disabled={isRoomBusy}
                    onClick={() => void handleOpenRoom(room)}
                    className="rounded border border-accent/50 bg-accent/10 px-3 py-1.5 font-mono text-xs text-accent hover:bg-accent/20"
                  >
                    Open Vault Room
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBurnRoom(room.id)}
                    className="rounded border border-danger/50 bg-danger/10 px-3 py-1.5 font-mono text-xs text-rose-200 hover:bg-danger/20"
                  >
                    Burn
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleDownloadReceipt(room.id)}
                className="rounded border border-border bg-elevated px-3 py-1.5 font-mono text-xs text-zinc-200 hover:border-zinc-500"
              >
                Ed25519 Receipt
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
