"use client";

import { useCallback, useEffect, useState } from "react";
import { DocumentCaptureModal } from "@/components/shared/DocumentCaptureModal";
import { PhoneScanQrModal } from "@/components/shared/PhoneScanQrModal";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  DownloadIcon,
  Input,
  LockIcon,
  ProgressBar,
  SendIcon,
  UnlockIcon,
} from "@/components/ui";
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

interface TransferProgressState {
  label: string;
  value?: number;
  max?: number;
  indeterminate?: boolean;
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
  const [progress, setProgress] = useState<TransferProgressState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gone, setGone] = useState(!available);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [qrUrl, setQrUrl] = useState("");

  const unlockRoom = useCallback(
    async (keyBytes: Uint8Array<ArrayBuffer>, pinValue?: string) => {
      setIsBusy(true);
      setErrorMsg(null);
      setProgress({
        label: pinRequired
          ? "Checking access PIN and preparing private room..."
          : "Preparing private exchange room...",
        indeterminate: true,
      });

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

        setProgress({
          label: "Opening room in your browser...",
          indeterminate: true,
        });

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
        setProgress(null);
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

  async function uploadSingleFileToRoom(targetFile: File) {
    if (!fragmentKey || !roomToken) return;
    const chunkCount = calculateChunkCount(targetFile.size, CHUNK_SIZE_BYTES);
    setProgress({
      label: `Initializing encrypted room file upload (${chunkCount} chunks)...`,
      indeterminate: true,
    });

    const itemId = crypto.randomUUID();
    const initRes = await fetch(`/api/rooms/${roomId}/items/init`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Gateward-Room-Token": roomToken,
      },
      body: JSON.stringify({
        item_id: itemId,
        chunk_count: chunkCount,
        total_size_bytes: targetFile.size,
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
      source: fromBlob(targetFile),
      payloadKey: subkeys.itemPayloadKey,
      transferUuid: itemId,
      chunkCount,
      uploadUrls: initData.upload_urls,
      onProgress: ({ completedChunks, totalChunks }) => {
        setProgress({
          label: `Encrypting & uploading ${targetFile.name} (${completedChunks}/${totalChunks})...`,
          value: completedChunks,
          max: totalChunks,
        });
      },
    });

    const safeName = sanitizeBundleFilename(targetFile.name);
    const encMeta = await encryptRoomItemMetadata(
      {
        version: 1,
        kind: "file",
        filename: safeName,
        mimeType: targetFile.type || "application/octet-stream",
        originalSizeBytes: targetFile.size,
        chunkCount,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      },
      subkeys.itemMetaKey,
      roomId,
      itemId,
    );

    const compRes = await fetch(
      `/api/rooms/${roomId}/items/${itemId}/complete`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Gateward-Room-Token": roomToken,
        },
        body: JSON.stringify({ encrypted_metadata: encodeBase64Url(encMeta) }),
      },
    );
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
        originalSizeBytes: targetFile.size,
      },
    ]);
  }

  async function handleUploadFiles(filesToSend: readonly File[]) {
    if (!fragmentKey || !roomToken || filesToSend.length === 0 || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      for (const f of filesToSend) {
        await uploadSingleFileToRoom(f);
      }
      setSelectedFile(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "File upload failed.");
    } finally {
      setProgress(null);
      setIsBusy(false);
    }
  }

  async function handleUploadFile() {
    if (!selectedFile) return;
    await handleUploadFiles([selectedFile]);
  }

  async function handleDownloadFile(item: GuestItemView) {
    if (!fragmentKey || !roomToken || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    setProgress({
      label: `Downloading & decrypting ${item.filename ?? "file"}...`,
      indeterminate: true,
    });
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
        setProgress({
          label: `Decrypting chunk ${i + 1} of ${data.download_urls.length}...`,
          value: i + 1,
          max: data.download_urls.length,
        });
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
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to decrypt file.",
      );
    } finally {
      setProgress(null);
      setIsBusy(false);
    }
  }

  if (gone) {
    return (
      <Card padding="lg">
        <Badge variant="neutral" size="sm">
          Room Unavailable
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          This exchange room is no longer available
        </h1>
        <p className="mt-2 text-sm text-fg-secondary">
          It may have expired or been permanently burned by the sender.
        </p>
      </Card>
    );
  }

  if (missingKey) {
    return (
      <Card variant="warning" padding="lg">
        <Badge variant="warning" size="sm">
          Missing Fragment Key
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          Decryption key `#&lt;roomKey&gt;` missing from URL
        </h1>
        <p className="mt-2 text-sm text-fg-secondary">
          Request the complete Exchange Room link from the host. Gateward never
          receives the URL fragment key.
        </p>
      </Card>
    );
  }

  if (!roomToken) {
    return (
      <Card padding="lg" className="space-y-5">
        <div>
          <Badge variant="accent" size="sm" dot>
            Private exchange room
          </Badge>
          <h1 className="mt-3 text-xl font-semibold text-fg sm:text-2xl">
            {pinRequired
              ? "Enter access PIN to open room"
              : "Opening private exchange room..."}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
            {pinRequired
              ? "Enter the PIN shared by the host to unlock messages and files (5 incorrect attempts close this room)."
              : "Everything unlocks right inside your browser."}
          </p>
        </div>

        {progress && (
          <div className="rounded-xl border border-border bg-surface-subtle p-3.5">
            <ProgressBar
              label={progress.label}
              value={progress.value}
              max={progress.max}
              indeterminate={progress.indeterminate}
            />
          </div>
        )}

        {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

        {pinRequired && fragmentKey && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void unlockRoom(fragmentKey, pinInput);
            }}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1">
              <Input
                id="guest-room-pin"
                type="password"
                label="Access PIN"
                required
                monospace
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Enter room PIN"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isBusy}
              loadingLabel="Opening room..."
              leftIcon={<UnlockIcon className="h-4 w-4" />}
            >
              Enter exchange room
            </Button>
          </form>
        )}

        <SecurityDetailsDisclosure
          title="How this is protected"
          summaryHint="Technical details"
          items={[
            { label: "Room ID", value: roomId, mono: true },
            {
              label: "Encryption",
              value: "End-to-end AES-256-GCM with browser URL #fragment key",
            },
          ]}
        />
      </Card>
    );
  }

  return (
    <Card padding="lg" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent" size="sm" dot>
              Private exchange room
            </Badge>
            {pinRequired && (
              <Badge variant="info" size="sm">
                <LockIcon className="mr-1 inline h-3 w-3" />
                PIN verified
              </Badge>
            )}
          </div>
          <h1 className="mt-3 text-xl font-semibold text-fg sm:text-2xl">
            {roomTitle}
          </h1>
          {roomDescription && (
            <p className="mt-1.5 text-sm leading-relaxed text-fg-secondary">
              {roomDescription}
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              if (typeof window !== "undefined") {
                setQrUrl(window.location.href);
                setShowQrModal(true);
              }
            }}
          >
            Scan with phone
          </Button>
          <div className="text-right text-[11px] text-muted">
            <p className="font-medium">Closes automatically</p>
            <p className="mt-0.5 text-fg-secondary">
              {new Date(expiresAtIso).toLocaleString()}
            </p>
          </div>
        </div>
      </div>

      {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

      {progress && (
        <div className="rounded-xl border border-border bg-surface-subtle p-3.5">
          <ProgressBar
            label={progress.label}
            value={progress.value}
            max={progress.max}
            indeterminate={progress.indeterminate}
          />
        </div>
      )}

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-fg-secondary">
            Shared notes &amp; files ({items.length})
          </p>
        </div>

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-strong bg-surface-subtle px-4 py-6 text-center text-xs text-muted">
            No messages or files yet. Send a private note or upload a file
            below.
          </div>
        ) : (
          <div className="space-y-2.5">
            {items.map((item) => (
              <div
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                  item.authorRole === "host"
                    ? "border-border bg-surface-subtle"
                    : "border-accent/30 bg-accent/5"
                }`}
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={item.authorRole === "host" ? "neutral" : "accent"}
                      size="sm"
                    >
                      {item.authorRole === "host" ? "Host" : "Guest"}
                    </Badge>
                    <span className="text-[11px] text-muted">
                      #{item.seq} · {item.kind === "file" ? "File" : "Note"} ·{" "}
                      {formatBytes(item.originalSizeBytes)}
                    </span>
                  </div>

                  {item.kind === "note" ? (
                    <p className="leading-relaxed whitespace-pre-wrap text-fg">
                      {item.noteText}
                    </p>
                  ) : (
                    <p className="truncate font-mono font-medium text-fg">
                      {item.filename}
                    </p>
                  )}
                </div>

                {item.kind === "file" && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => void handleDownloadFile(item)}
                    leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                  >
                    Download
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <form
        onSubmit={handlePostNote}
        className="flex flex-col gap-2 border-t border-border pt-5 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <Input
            id="guest-room-note"
            type="text"
            label="Send a private note"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Write a note..."
          />
        </div>
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={isBusy || !noteInput.trim()}
          leftIcon={<SendIcon className="h-3.5 w-3.5" />}
        >
          Send note
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-4">
        <div className="space-y-1">
          <label
            htmlFor="guest-room-file-input"
            className="block text-xs font-medium text-fg-secondary"
          >
            Share a file privately
          </label>
          <input
            id="guest-room-file-input"
            type="file"
            disabled={isBusy}
            onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            className="text-xs text-fg-secondary file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-elevated file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-fg"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isBusy}
            onClick={() => setShowCaptureModal(true)}
          >
            Take photo / scan pages
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isBusy || !selectedFile}
            onClick={() => void handleUploadFile()}
          >
            Upload file
          </Button>
        </div>
      </div>

      <SecurityDetailsDisclosure
        title="How this is protected"
        summaryHint="Technical details"
        items={[
          { label: "Room ID", value: roomId, mono: true },
          {
            label: "Encryption",
            value: "End-to-end AES-256-GCM (5 MiB chunks, #fragment key)",
          },
        ]}
      />

      <PhoneScanQrModal
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
        title="Open this Exchange Room on your phone"
        description="Scan to jump straight into this encrypted room on your phone camera and scan pages directly."
        targetUrl={qrUrl}
        hasSecretFragment
      />

      <DocumentCaptureModal
        isOpen={showCaptureModal}
        onClose={() => setShowCaptureModal(false)}
        maxBytes={100 * 1024 * 1024}
        title="Scan pages directly into Exchange Room"
        onConfirmFiles={(captured) => {
          void handleUploadFiles(captured);
        }}
      />
    </Card>
  );
}
