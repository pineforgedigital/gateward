"use client";

import { useCallback, useEffect, useState } from "react";
import {
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  decodeBase64Url,
  decodeRoomKey,
  decryptChunk,
  decryptRoomItemMetadata,
  decryptRoomMetadata,
  decryptRoomNote,
  deriveRoomAccessVerifier,
  deriveRoomItemKeys,
  deriveSplitPinKeys,
  encodeBase64Url,
  encryptRoomItemMetadata,
  encryptRoomNote,
  fromBlob,
  sanitizeBundleFilename,
} from "@/lib/crypto";
import { buildPowHeaders } from "@/lib/security/pow-client";
import { formatBytes } from "@/lib/transfers/format";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

interface GuestRoomPortalProps {
  readonly roomId: string;
  readonly available: boolean;
  readonly pinRequired: boolean;
  readonly pinSaltB64: string | null;
  readonly expiresAtIso: string;
}

interface RawServerItem {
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

interface GuestItemView {
  readonly id: string;
  readonly seq: number;
  readonly authorRole: "host" | "guest";
  readonly kind: "note" | "file";
  readonly noteText?: string;
  readonly filename?: string;
  readonly originalSizeBytes: number;
}

export function GuestRoomPortal({
  roomId,
  available,
  pinRequired,
  pinSaltB64,
  expiresAtIso,
}: GuestRoomPortalProps) {
  const [fragmentKey, setFragmentKey] = useState<Uint8Array<ArrayBuffer> | null>(
    null,
  );
  const [missingKey, setMissingKey] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinKey, setPinKey] = useState<Uint8Array<ArrayBuffer> | undefined>(
    undefined,
  );
  const [roomToken, setRoomToken] = useState<string | null>(null);
  const [roomTitle, setRoomTitle] = useState<string | null>(null);
  const [roomDescription, setRoomDescription] = useState<string | undefined>(
    undefined,
  );
  const [items, setItems] = useState<readonly GuestItemView[]>([]);
  const [noteInput, setNoteInput] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gone, setGone] = useState(!available);

  const unlockRoom = useCallback(
    async (keyBytes: Uint8Array<ArrayBuffer>, pinValue?: string) => {
      setIsBusy(true);
      setErrorMsg(null);
      try {
        let derivedPinKey: Uint8Array<ArrayBuffer> | undefined;
        let pinAuthVerifierB64: string | undefined;
        if (pinRequired) {
          if (!pinSaltB64 || !pinValue?.trim()) {
            throw new Error("Enter the 2FA PIN shared by the room host.");
          }
          const splitPin = await deriveSplitPinKeys(
            pinValue.trim(),
            decodeBase64Url(pinSaltB64),
          );
          derivedPinKey = splitPin.pinKey;
          pinAuthVerifierB64 = encodeBase64Url(splitPin.pinAuthVerifier);
        }

        const accessVerifier = await deriveRoomAccessVerifier(
          keyBytes,
          roomId,
          derivedPinKey,
        );
        const powHeaders = await buildPowHeaders("room_access");
        const res = await fetch(`/api/rooms/${roomId}/access`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...powHeaders,
          },
          body: JSON.stringify({
            access_verifier: encodeBase64Url(accessVerifier),
            ...(pinAuthVerifierB64
              ? { pin_auth_verifier: pinAuthVerifierB64 }
              : {}),
          }),
        });

        if (res.status === 410) {
          setGone(true);
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          error?: string;
          attempts_remaining?: number;
          room_token?: string;
          room?: { encrypted_room_meta: string };
          items?: RawServerItem[];
        } | null;
        if (!res.ok || !data?.room_token || !data.room) {
          const extra =
            data?.attempts_remaining !== undefined
              ? ` (${data.attempts_remaining} attempts remaining)`
              : "";
          throw new Error(
            `${data?.error ?? "Unable to unlock exchange room."}${extra}`,
          );
        }

        const meta = await decryptRoomMetadata(
          decodeBase64Url(data.room.encrypted_room_meta),
          keyBytes,
          roomId,
          derivedPinKey,
        );

        const decItems: GuestItemView[] = [];
        for (const item of data.items ?? []) {
          const subkeys = await deriveRoomItemKeys(
            keyBytes,
            roomId,
            item.id,
            derivedPinKey,
          );
          const itemMeta = await decryptRoomItemMetadata(
            decodeBase64Url(item.encrypted_metadata),
            subkeys.itemMetaKey,
            roomId,
            item.id,
          );
          let noteText: string | undefined;
          if (item.kind === "note" && item.encrypted_note) {
            noteText = await decryptRoomNote(
              decodeBase64Url(item.encrypted_note),
              subkeys.itemPayloadKey,
              roomId,
              item.id,
            );
          }
          decItems.push({
            id: item.id,
            seq: item.seq,
            authorRole: item.author_role,
            kind: item.kind,
            noteText,
            filename:
              "filename" in itemMeta && itemMeta.filename
                ? itemMeta.filename
                : undefined,
            originalSizeBytes: itemMeta.originalSizeBytes,
          });
        }

        setPinKey(derivedPinKey);
        setRoomToken(data.room_token);
        setRoomTitle(meta.title);
        setRoomDescription(meta.description);
        setItems(decItems);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to unlock room.",
        );
      } finally {
        setIsBusy(false);
      }
    },
    [pinRequired, pinSaltB64, roomId],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      const rawHash = window.location.hash.replace(/^#/, "").trim();
      if (!rawHash) {
        setMissingKey(true);
        return;
      }
      let decoded: Uint8Array<ArrayBuffer>;
      try {
        decoded = decodeRoomKey(rawHash);
      } catch {
        if (!cancelled) setMissingKey(true);
        return;
      }
      if (cancelled) return;
      setFragmentKey(decoded);
      if (available && !pinRequired) {
        await unlockRoom(decoded);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [available, pinRequired, unlockRoom]);

  async function handlePostNote(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!fragmentKey || !roomToken || !noteInput.trim() || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const itemId = crypto.randomUUID();
      const subkeys = await deriveRoomItemKeys(
        fragmentKey,
        roomId,
        itemId,
        pinKey,
      );
      const noteText = noteInput.trim();
      const noteBytes = new TextEncoder().encode(noteText).byteLength;
      const [encMeta, encNote] = await Promise.all([
        encryptRoomItemMetadata(
          { version: 1, kind: "note", originalSizeBytes: noteBytes },
          subkeys.itemMetaKey,
          roomId,
          itemId,
        ),
        encryptRoomNote(noteText, subkeys.itemPayloadKey, roomId, itemId),
      ]);

      const res = await fetch(`/api/rooms/${roomId}/items/note`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Gateward-Room-Token": roomToken,
        },
        body: JSON.stringify({
          item_id: itemId,
          encrypted_metadata: encodeBase64Url(encMeta),
          encrypted_note: encodeBase64Url(encNote),
        }),
      });
      if (res.status === 410) {
        setGone(true);
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to post encrypted note.");
      }
      const data = (await res.json()) as { item: RawServerItem };
      setItems((prev) => [
        ...prev,
        {
          id: data.item.id,
          seq: data.item.seq,
          authorRole: data.item.author_role,
          kind: "note",
          noteText,
          originalSizeBytes: noteBytes,
        },
      ]);
      setNoteInput("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send note.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleUploadFile() {
    if (!fragmentKey || !roomToken || !selectedFile || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const itemId = crypto.randomUUID();
      const chunkCount = calculateChunkCount(selectedFile.size, CHUNK_SIZE_BYTES);
      const initRes = await fetch(`/api/rooms/${roomId}/items/init`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Gateward-Room-Token": roomToken,
        },
        body: JSON.stringify({
          item_id: itemId,
          chunk_count: chunkCount,
          total_size_bytes: selectedFile.size,
        }),
      });
      if (initRes.status === 410) {
        setGone(true);
        return;
      }
      if (!initRes.ok) {
        const err = (await initRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to initialize file upload.");
      }
      const initData = (await initRes.json()) as { upload_urls: string[] };
      const subkeys = await deriveRoomItemKeys(
        fragmentKey,
        roomId,
        itemId,
        pinKey,
      );

      await uploadEncryptedChunksParallel({
        source: fromBlob(selectedFile),
        payloadKey: subkeys.itemPayloadKey,
        transferUuid: itemId,
        chunkCount,
        uploadUrls: initData.upload_urls,
      });

      const safeName = sanitizeBundleFilename(selectedFile.name);
      const encMeta = await encryptRoomItemMetadata(
        {
          version: 1,
          kind: "file",
          filename: safeName,
          mimeType: selectedFile.type || "application/octet-stream",
          originalSizeBytes: selectedFile.size,
          chunkCount,
          chunkSizeBytes: CHUNK_SIZE_BYTES,
        },
        subkeys.itemMetaKey,
        roomId,
        itemId,
      );

      const compRes = await fetch(`/api/rooms/${roomId}/items/${itemId}/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Gateward-Room-Token": roomToken,
        },
        body: JSON.stringify({ encrypted_metadata: encodeBase64Url(encMeta) }),
      });
      if (!compRes.ok) {
        const err = (await compRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to finalize file upload.");
      }
      const compData = (await compRes.json()) as { item: RawServerItem };
      setItems((prev) => [
        ...prev,
        {
          id: compData.item.id,
          seq: compData.item.seq,
          authorRole: compData.item.author_role,
          kind: "file",
          filename: safeName,
          originalSizeBytes: selectedFile.size,
        },
      ]);
      setSelectedFile(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "File upload failed.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleDownloadFile(item: GuestItemView) {
    if (!fragmentKey || !roomToken || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/rooms/${roomId}/items/${item.id}/download`,
        {
          headers: { "X-Gateward-Room-Token": roomToken },
          cache: "no-store",
        },
      );
      if (res.status === 410) {
        setGone(true);
        return;
      }
      if (!res.ok) {
        throw new Error("Unable to fetch file download URLs.");
      }
      const data = (await res.json()) as {
        encrypted_metadata: string;
        download_urls: string[];
      };
      const subkeys = await deriveRoomItemKeys(
        fragmentKey,
        roomId,
        item.id,
        pinKey,
      );
      const itemMeta = await decryptRoomItemMetadata(
        decodeBase64Url(data.encrypted_metadata),
        subkeys.itemMetaKey,
        roomId,
        item.id,
      );
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (let i = 0; i < data.download_urls.length; i++) {
        const chunkRes = await fetch(data.download_urls[i]!);
        if (!chunkRes.ok) {
          throw new Error(`Chunk download ${i + 1} failed.`);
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
      setIsBusy(false);
    }
  }

  if (gone) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8">
        <p className="font-mono text-xs tracking-widest text-muted uppercase">
          Room Unavailable
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-50">
          This exchange room is no longer available
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          It may have expired or been permanently burned by the sender.
        </p>
      </div>
    );
  }

  if (missingKey) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8">
        <p className="font-mono text-xs tracking-widest text-warning uppercase">
          Missing Fragment Key
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-50">
          Decryption key `#&lt;roomKey&gt;` missing from URL
        </h1>
      </div>
    );
  }

  if (!roomToken) {
    return (
      <div className="space-y-4 rounded-lg border border-border bg-surface p-8">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Zero-Knowledge Room Gate
        </p>
        <h1 className="text-xl font-semibold text-zinc-50">
          {pinRequired ? "Enter 2FA PIN to unlock room" : "Unlocking Exchange Room..."}
        </h1>
        {errorMsg && (
          <p role="alert" className="text-xs text-rose-300">
            {errorMsg}
          </p>
        )}
        {pinRequired && fragmentKey && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void unlockRoom(fragmentKey, pinInput);
            }}
            className="flex flex-wrap gap-3"
          >
            <input
              type="password"
              required
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Enter room PIN"
              className="rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              disabled={isBusy}
              className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-40"
            >
              {isBusy ? "Verifying Proof..." : "Unlock Exchange Room"}
            </button>
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 rounded-lg border border-border bg-surface p-6 sm:p-8">
      <div className="border-b border-border pb-4">
        <p className="font-mono text-xs text-accent uppercase">
          Encrypted Client Room · Expires {expiresAtIso}
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50">{roomTitle}</h1>
        {roomDescription && (
          <p className="mt-1 text-sm text-zinc-400">{roomDescription}</p>
        )}
      </div>

      {errorMsg && (
        <p role="alert" className="text-xs text-rose-300">
          {errorMsg}
        </p>
      )}

      <div className="space-y-3">
        {items.length === 0 ? (
          <p className="text-xs text-muted">No encrypted messages or files yet.</p>
        ) : (
          items.map((item) => (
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
                  disabled={isBusy}
                  onClick={() => void handleDownloadFile(item)}
                  className="rounded border border-border bg-elevated px-3 py-1 font-mono text-xs text-zinc-100 hover:border-accent"
                >
                  Decrypt & Download
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <form onSubmit={handlePostNote} className="flex flex-wrap gap-2">
        <input
          type="text"
          value={noteInput}
          onChange={(e) => setNoteInput(e.target.value)}
          placeholder="Post an encrypted reply note..."
          className="min-w-60 flex-1 rounded-md border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={isBusy || !noteInput.trim()}
          className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-40"
        >
          Send Encrypted Note
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <input
          type="file"
          onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
          className="text-xs text-zinc-300"
        />
        <button
          type="button"
          disabled={isBusy || !selectedFile}
          onClick={() => void handleUploadFile()}
          className="rounded-md border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-100 hover:border-accent disabled:opacity-40"
        >
          Encrypt & Upload File
        </button>
      </div>
    </div>
  );
}
