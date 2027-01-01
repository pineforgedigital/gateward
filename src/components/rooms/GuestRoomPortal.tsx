"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { DocumentCaptureModal } from "@/components/shared/DocumentCaptureModal";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { PhoneScanQrModal } from "@/components/shared/PhoneScanQrModal";
import { RequestNewLinkHelper } from "@/components/shared/RequestNewLinkHelper";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import { TransferProgressPanel } from "@/components/shared/TransferProgressPanel";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  DownloadIcon,
  Input,
  LockIcon,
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
  unwrapContentPinKey,
} from "@/lib/crypto";
import {
  consumeFragmentKey,
  forgetFragmentKey,
  scheduleFragmentKeyEviction,
} from "@/lib/security/fragment-key-cache";
import { buildPowHeaders } from "@/lib/security/pow-client";
import { formatRecipientMessage } from "@/lib/i18n/recipient";
import { formatBytes } from "@/lib/transfers/format";
import {
  fetchChunkWithRetry,
  TransferController,
  type TransferTelemetrySnapshot,
  TransferTelemetryTracker,
} from "@/lib/transfers/resilient-transfer";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";
import { buildStoreZip, type StoreZipEntry } from "@/lib/transfers/zip";

interface GuestRoomPortalProps {
  readonly roomId: string;
  readonly available: boolean;
  readonly guestUploadsPaused?: boolean;
  readonly pinRequired: boolean;
  readonly pinSaltB64: string | null;
  readonly maxTotalBytes?: number;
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
  telemetry?: TransferTelemetrySnapshot | null;
}

export function GuestRoomPortal({
  roomId,
  available,
  guestUploadsPaused: initialGuestUploadsPaused = false,
  pinRequired,
  pinSaltB64,
  maxTotalBytes = 2 * 1024 * 1024 * 1024,
  expiresAtIso,
}: GuestRoomPortalProps) {
  const { locale, t } = useRecipientLocale();
  const r = t.room;
  const rRef = useRef(r);
  useEffect(() => {
    rRef.current = r;
  }, [r]);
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
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [progress, setProgress] = useState<TransferProgressState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gone, setGone] = useState(!available);
  const [guestUploadsPaused, setGuestUploadsPaused] = useState(
    initialGuestUploadsPaused,
  );
  const [showQrModal, setShowQrModal] = useState(false);
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [qrUrl, setQrUrl] = useState("");
  const fragmentKeyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const rawFragmentKeyRef = useRef<string | null>(null);
  const pinKeyRef = useRef<Uint8Array<ArrayBuffer> | undefined>(undefined);
  const activeDownloadUrlsRef = useRef<Set<string>>(new Set());
  const revokeTimersRef = useRef<Set<number>>(new Set());
  const hasAutoUnlockedRef = useRef(false);

  useEffect(() => {
    fragmentKeyRef.current = fragmentKey;
  }, [fragmentKey]);

  useEffect(() => {
    pinKeyRef.current = pinKey;
  }, [pinKey]);

  useEffect(() => {
    const downloadUrls = activeDownloadUrlsRef.current;
    const revokeTimers = revokeTimersRef.current;

    function zeroSensitiveKeys() {
      fragmentKeyRef.current?.fill(0);
      fragmentKeyRef.current = null;
      rawFragmentKeyRef.current = null;
      pinKeyRef.current?.fill(0);
      pinKeyRef.current = undefined;
      for (const timer of revokeTimers) {
        window.clearTimeout(timer);
      }
      revokeTimers.clear();
      for (const url of downloadUrls) {
        URL.revokeObjectURL(url);
      }
      downloadUrls.clear();
    }

    function handlePageHide() {
      zeroSensitiveKeys();
    }

    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      zeroSensitiveKeys();
    };
  }, [roomId]);

  const decryptServerItems = useCallback(
    async (
      rawItems: readonly RawServerItem[],
      keyBytes: Uint8Array<ArrayBuffer>,
      contentPinKey: Uint8Array<ArrayBuffer> | undefined,
    ): Promise<GuestItemView[]> => {
      const decItems: GuestItemView[] = [];
      for (const item of rawItems) {
        const subkeys = await deriveRoomItemKeys(
          keyBytes,
          roomId,
          item.id,
          contentPinKey,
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
      return decItems;
    },
    [roomId],
  );

  const unlockRoom = useCallback(
    async (keyBytes: Uint8Array<ArrayBuffer>, pinValue?: string) => {
      const currentR = rRef.current;
      setIsBusy(true);
      setErrorMsg(null);
      setProgress({
        label: pinRequired
          ? currentR.checkingPinProgress
          : currentR.openingRoomProgress,
        indeterminate: true,
      });

      let derivedPinKey: Uint8Array<ArrayBuffer> | undefined;
      let unlockSucceeded = false;
      try {
        let pinAuthVerifierB64: string | undefined;
        let accessVerifier: Uint8Array<ArrayBuffer> | undefined;
        if (pinRequired) {
          if (!pinSaltB64 || !pinValue?.trim()) {
            throw new Error(currentR.enterPinError);
          }
          const splitPin = await deriveSplitPinKeys(
            pinValue.trim(),
            decodeBase64Url(pinSaltB64),
          );
          try {
            derivedPinKey = splitPin.pinKey;
            pinAuthVerifierB64 = encodeBase64Url(splitPin.pinAuthVerifier);
          } finally {
            splitPin.pinAuthVerifier.fill(0);
          }
        }

        let res: Response;
        try {
          accessVerifier = await deriveRoomAccessVerifier(
            keyBytes,
            roomId,
            derivedPinKey,
          );
          const powHeaders = await buildPowHeaders("room_access");

          setProgress({
            label: currentR.decryptingRoomProgress,
            indeterminate: true,
          });

          res = await fetch(`/api/rooms/${roomId}/access`, {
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
        } finally {
          accessVerifier?.fill(0);
        }

        if (res.status === 410) {
          derivedPinKey?.fill(0);
          setGone(true);
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          error?: string;
          attempts_remaining?: number;
          room_token?: string;
          room?: {
            encrypted_room_meta: string;
            guest_uploads_paused?: boolean;
            pin_key_mode?: "legacy_ikm" | "wrapped_ikm" | "gate_only";
            wrapped_content_pin_key?: string | null;
          };
          items?: RawServerItem[];
        } | null;
        if (!res.ok || !data?.room_token || !data.room) {
          const extra =
            data?.attempts_remaining !== undefined
              ? ` (${data.attempts_remaining} attempts remaining)`
              : "";
          throw new Error(
            `${data?.error ?? "Unable to unlock Client Room."}${extra}`,
          );
        }

        let effectiveContentPinKey: Uint8Array<ArrayBuffer> | undefined =
          derivedPinKey;
        const pinMode = data.room.pin_key_mode ?? "legacy_ikm";
        if (pinMode === "wrapped_ikm") {
          if (!derivedPinKey || !data.room.wrapped_content_pin_key) {
            throw new Error("Missing wrapped content key for rotated PIN.");
          }
          const unwrapped = await unwrapContentPinKey(
            keyBytes,
            derivedPinKey,
            decodeBase64Url(data.room.wrapped_content_pin_key),
            roomId,
          );
          derivedPinKey.fill(0);
          derivedPinKey = unwrapped;
          effectiveContentPinKey = unwrapped;
        } else if (pinMode === "gate_only") {
          derivedPinKey?.fill(0);
          derivedPinKey = undefined;
          effectiveContentPinKey = undefined;
        }

        const meta = await decryptRoomMetadata(
          decodeBase64Url(data.room.encrypted_room_meta),
          keyBytes,
          roomId,
          effectiveContentPinKey,
        );

        const decItems = await decryptServerItems(
          data.items ?? [],
          keyBytes,
          effectiveContentPinKey,
        );

        unlockSucceeded = true;
        setPinInput("");
        setPinKey(effectiveContentPinKey);
        setGuestUploadsPaused(Boolean(data.room.guest_uploads_paused));
        setRoomToken(data.room_token);
        setRoomTitle(meta.title);
        setRoomDescription(meta.description);
        setItems(decItems);
      } catch (err) {
        if (!err) return;
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to unlock room.",
        );
      } finally {
        if (
          typeof unlockSucceeded === "boolean" &&
          !unlockSucceeded &&
          typeof derivedPinKey !== "undefined"
        ) {
          derivedPinKey?.fill(0);
        }
        setProgress(null);
        setIsBusy(false);
      }
    },
    [
      decryptServerItems,
      pinRequired,
      pinSaltB64,
      roomId,
    ],
  );

  async function handleRefreshRoom() {
    if (!fragmentKey || !roomToken || isBusy || isRefreshing) return;
    setIsRefreshing(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/rooms/${roomId}/access`, {
        method: "GET",
        headers: { "X-Gateward-Room-Token": roomToken },
        cache: "no-store",
      });
      if (res.status === 410) {
        setGone(true);
        return;
      }
      if (res.status === 401) {
        setRoomToken(null);
        setErrorMsg(rRef.current.sessionExpiredNotice);
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Unable to refresh room updates.");
      }
      const data = (await res.json()) as {
        guest_uploads_paused?: boolean;
        items?: RawServerItem[];
      };
      const decItems = await decryptServerItems(
        data.items ?? [],
        fragmentKey,
        pinKey,
      );
      setGuestUploadsPaused(Boolean(data.guest_uploads_paused));
      setItems(decItems);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to refresh room updates.",
      );
    } finally {
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    const fragmentScope = `room:${roomId}`;
    const rawHash = consumeFragmentKey(fragmentScope)?.trim() ?? "";

    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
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
      if (cancelled) {
        decoded.fill(0);
        return;
      }
      rawFragmentKeyRef.current = rawHash;
      setFragmentKey(decoded);
      if (available && !pinRequired && !hasAutoUnlockedRef.current) {
        hasAutoUnlockedRef.current = true;
        await unlockRoom(decoded);
      }
    })();

    const handlePageHide = () => {
      forgetFragmentKey(fragmentScope);
    };
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", handlePageHide);
      scheduleFragmentKeyEviction(fragmentScope);
    };
  }, [available, pinRequired, roomId, unlockRoom]);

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
      if (res.status === 401) {
        setRoomToken(null);
        setErrorMsg(rRef.current.sessionExpiredNotice);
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

  async function uploadSingleFileToRoom(targetFile: File): Promise<boolean> {
    if (!fragmentKey || !roomToken) return false;
    const chunkCount = calculateChunkCount(targetFile.size, CHUNK_SIZE_BYTES);
    setProgress({
      label: formatRecipientMessage(r.initializingUploadProgress, {
        parts: chunkCount,
      }),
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
      return false;
    }
    if (initRes.status === 401) {
      setRoomToken(null);
      setErrorMsg(rRef.current.sessionExpiredNotice);
      return false;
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

    const uploadController = new TransferController();
    const uploadTelemetry = new TransferTelemetryTracker({
      totalBytes: targetFile.size,
      totalChunks: chunkCount,
    });
    try {
      await uploadEncryptedChunksParallel({
        source: fromBlob(targetFile),
        payloadKey: subkeys.itemPayloadKey,
        transferUuid: itemId,
        chunkCount,
        uploadUrls: initData.upload_urls,
        controller: uploadController,
        onTelemetry: (telemetry) => {
          setProgress({
            label: formatRecipientMessage(r.uploadingFileProgress, {
              filename: targetFile.name,
              completed: telemetry.completedChunks,
              total: telemetry.totalChunks,
            }),
            value: telemetry.completedChunks,
            max: telemetry.totalChunks,
            telemetry,
          });
        },
        onProgress: ({ completedChunks, totalChunks }) => {
          setProgress((prev) => ({
            label: formatRecipientMessage(r.uploadingFileProgress, {
              filename: targetFile.name,
              completed: completedChunks,
              total: totalChunks,
            }),
            value: completedChunks,
            max: totalChunks,
            telemetry:
              prev?.telemetry ??
              uploadTelemetry.snapshot({
                paused: uploadController.isPaused(),
                offline: uploadController.isOffline(),
              }),
          }));
        },
      });
    } finally {
      uploadController.dispose();
    }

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
    if (compRes.status === 401) {
      setRoomToken(null);
      setErrorMsg(rRef.current.sessionExpiredNotice);
      return false;
    }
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
    return true;
  }

  async function handleUploadFiles(filesToSend: readonly File[]) {
    if (!fragmentKey || !roomToken || filesToSend.length === 0 || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    try {
      for (const f of filesToSend) {
        const ok = await uploadSingleFileToRoom(f);
        if (!ok) {
          return;
        }
      }
      setSelectedFiles([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "File upload failed.");
    } finally {
      setProgress(null);
      setIsBusy(false);
    }
  }

  async function handleUploadFile() {
    if (selectedFiles.length === 0) return;
    await handleUploadFiles(selectedFiles);
  }

  async function fetchAndDecryptGuestFile(
    item: GuestItemView,
    options?: {
      onChunkProgress?: (completed: number, total: number, telemetry: TransferTelemetrySnapshot) => void;
    },
  ): Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    mimeType: string;
    filename: string;
  } | null> {
    if (!fragmentKey || !roomToken) return null;
    const controller = new TransferController();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let totalBytes = 0;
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
        return null;
      }
      if (res.status === 401) {
        setRoomToken(null);
        setErrorMsg(rRef.current.sessionExpiredNotice);
        return null;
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
      const totalChunks = Math.max(1, data.download_urls.length);
      const tracker = new TransferTelemetryTracker({
        totalBytes: item.originalSizeBytes,
        totalChunks,
      });

      for (let i = 0; i < data.download_urls.length; i++) {
        const url = data.download_urls[i]!;
        options?.onChunkProgress?.(
          i,
          totalChunks,
          tracker.snapshot({
            paused: controller.isPaused(),
            offline: controller.isOffline(),
          }),
        );
        const cipher = await fetchChunkWithRetry({
          url,
          chunkIndex: i,
          controller,
          onRetry: (attempt, maxRetries) => {
            tracker.markRetry();
            setProgress({
              label: `Retrying part ${i + 1} of ${totalChunks} (attempt ${attempt}/${maxRetries})...`,
              value: i,
              max: totalChunks,
              telemetry: tracker.snapshot({
                paused: controller.isPaused(),
                offline: controller.isOffline(),
                retryingChunkIndex: i,
                retryAttempt: attempt,
                maxRetries,
              }),
            });
          },
        });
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
        tracker.recordChunk(plain.byteLength, i + 1);
        options?.onChunkProgress?.(
          i + 1,
          totalChunks,
          tracker.snapshot({
            paused: controller.isPaused(),
            offline: controller.isOffline(),
          }),
        );
      }

      const combined = new Uint8Array(new ArrayBuffer(totalBytes));
      let offset = 0;
      for (const p of parts) {
        combined.set(p, offset);
        offset += p.byteLength;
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
      controller.dispose();
      for (const p of parts) p.fill(0);
    }
  }

  function triggerBlobDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    activeDownloadUrlsRef.current.add(url);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    const timerId = window.setTimeout(() => {
      URL.revokeObjectURL(url);
      activeDownloadUrlsRef.current.delete(url);
      revokeTimersRef.current.delete(timerId);
    }, 10_000);
    revokeTimersRef.current.add(timerId);
  }

  async function handleDownloadFile(item: GuestItemView) {
    if (!fragmentKey || !roomToken || isBusy) return;
    setIsBusy(true);
    setErrorMsg(null);
    setProgress({
      label: `Downloading & decrypting ${item.filename ?? "file"}...`,
      indeterminate: true,
    });
    let fileBytes: Uint8Array<ArrayBuffer> | null = null;
    try {
      const decrypted = await fetchAndDecryptGuestFile(item, {
        onChunkProgress: (completed, total, telemetry) => {
          setProgress({
            label:
              completed === 0
                ? `Downloading & decrypting part 1 of ${total}...`
                : `Decrypted part ${completed} of ${total}`,
            value: completed,
            max: total,
            telemetry,
          });
        },
      });
      if (!decrypted) return;
      fileBytes = decrypted.bytes;
      triggerBlobDownload(
        new Blob([decrypted.bytes], { type: decrypted.mimeType }),
        decrypted.filename,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to decrypt file.",
      );
    } finally {
      fileBytes?.fill(0);
      setProgress(null);
      setIsBusy(false);
    }
  }

  async function handleDownloadAllFilesZip() {
    if (!fragmentKey || !roomToken || isBusy) return;
    const fileItems = items.filter((item) => item.kind === "file");
    if (fileItems.length === 0) return;

    setIsBusy(true);
    setErrorMsg(null);
    const entries: StoreZipEntry[] = [];
    let zipBytes: Uint8Array<ArrayBuffer> | null = null;
    try {
      for (let i = 0; i < fileItems.length; i++) {
        const item = fileItems[i]!;
        setProgress({
          label: `${r.zipBuildingLabel} (${i + 1}/${fileItems.length})`,
          value: i,
          max: fileItems.length,
        });
        const decrypted = await fetchAndDecryptGuestFile(item);
        if (!decrypted) return;
        entries.push({
          name: decrypted.filename,
          data: decrypted.bytes,
        });
      }
      setProgress({
        label: r.zipBuildingLabel,
        value: fileItems.length,
        max: fileItems.length,
      });
      zipBytes = buildStoreZip(entries);
      const slug =
        (roomTitle ?? "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || `room-${roomId.slice(0, 8)}`;
      triggerBlobDownload(
        new Blob([zipBytes], { type: "application/zip" }),
        `${slug}-files.zip`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to package room archive.",
      );
    } finally {
      for (const entry of entries) {
        entry.data.fill(0);
      }
      zipBytes?.fill(0);
      setProgress(null);
      setIsBusy(false);
    }
  }

  if (gone) {
    return (
      <Card padding="lg" className="space-y-4 gw-shadow-hero">
        <Badge variant="neutral" size="sm">
          {r.unavailableBadge}
        </Badge>
        <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">
          {r.unavailableHeading}
        </h1>
        <p className="text-sm leading-relaxed text-fg-secondary">
          {r.unavailableBody}
        </p>
        <RequestNewLinkHelper
          kind="room"
          resourceId={roomId}
          reason="unavailable"
        />
      </Card>
    );
  }

  if (missingKey) {
    return (
      <Card variant="warning" padding="lg" className="space-y-4 gw-shadow-hero">
        <Badge variant="warning" size="sm">
          {r.incompleteBadge}
        </Badge>
        <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">
          {r.missingKeyHeading}
        </h1>
        <p className="text-sm leading-relaxed text-fg-secondary">
          {r.missingKeyBeforeHash}{" "}
          <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-xs text-fg">
            #
          </code>{" "}
          {r.missingKeyAfterHash}
        </p>
        <RequestNewLinkHelper
          kind="room"
          resourceId={roomId}
          reason="missing_key"
        />
      </Card>
    );
  }

  if (!roomToken) {
    return (
      <Card padding="lg" className="space-y-5 border-t-2 border-t-accent gw-shadow-hero">
        <div>
          <Badge variant="accent" size="sm" dot>
            {r.headerBadge}
          </Badge>
          <h1 className="mt-3 font-display text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
            {pinRequired ? r.pinGateHeading : r.openingHeading}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
            {pinRequired ? r.pinGateSubtitle : r.openingSubtitle}
          </p>
        </div>

        {progress && (
          <TransferProgressPanel
            label={progress.label}
            completedChunks={progress.value ?? 0}
            totalChunks={progress.max ?? 1}
            indeterminate={progress.indeterminate}
            telemetry={progress.telemetry}
          />
        )}

        {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

        {!pinRequired && fragmentKey && errorMsg && !isBusy && (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={() => void unlockRoom(fragmentKey)}
              leftIcon={<UnlockIcon className="h-4 w-4" />}
            >
              Try again
            </Button>
          </div>
        )}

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
                label={r.pinLabel}
                required
                monospace
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder={r.pinPlaceholder}
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full sm:w-auto"
              loading={isBusy}
              loadingLabel={r.openingButtonLabel}
              leftIcon={<UnlockIcon className="h-4 w-4" />}
            >
              {r.enterRoomButton}
            </Button>
          </form>
        )}

        <SecurityDetailsDisclosure
          title={t.common.howProtected}
          summaryHint={t.common.technicalDetails}
          items={[
            { label: t.common.roomId, value: roomId, mono: true },
            {
              label: t.common.encryption,
              value: r.encryptionGateValue,
            },
          ]}
        />
      </Card>
    );
  }

  const fileItems = items.filter((item) => item.kind === "file");

  return (
    <Card padding="lg" className="min-w-0 space-y-6 border-t-2 border-t-accent gw-shadow-hero">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent" size="sm" dot>
              {r.headerBadge}
            </Badge>
            {pinRequired && (
              <Badge variant="neutral" size="sm">
                <LockIcon className="mr-1 inline h-3 w-3 text-accent" />
                {r.pinVerifiedBadge}
              </Badge>
            )}
            {guestUploadsPaused && (
              <Badge variant="warning" size="sm">
                {r.uploadsPausedBadge}
              </Badge>
            )}
          </div>
          <h1 className="mt-3 break-words font-display text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
            {roomTitle}
          </h1>
          {roomDescription && (
            <p className="mt-1.5 text-sm leading-relaxed text-fg-secondary">
              {roomDescription}
            </p>
          )}
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              if (typeof window !== "undefined") {
                const secretHash = rawFragmentKeyRef.current
                  ? `#${rawFragmentKeyRef.current}`
                  : "";
                setQrUrl(
                  `${window.location.origin}${window.location.pathname}${secretHash}`,
                );
                setShowQrModal(true);
              }
            }}
          >
            {t.common.scanWithPhone}
          </Button>
          <div className="text-left text-[11px] text-muted sm:text-right">
            <p className="font-medium">{r.closesAutomatically}</p>
            <p className="mt-0.5 tabular-nums text-fg-secondary">
              {new Date(expiresAtIso).toLocaleString(locale)}
            </p>
          </div>
        </div>
      </div>

      {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

      {progress && (
        <TransferProgressPanel
          label={progress.label}
          completedChunks={progress.value ?? 0}
          totalChunks={progress.max ?? 1}
          indeterminate={progress.indeterminate}
          telemetry={progress.telemetry}
        />
      )}

      <div className="rounded-xl border border-border bg-canvas p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
          <p className="text-xs font-semibold text-fg-secondary">
            {formatRecipientMessage(r.sharedHeading, { count: items.length })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {fileItems.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={() => void handleDownloadAllFilesZip()}
                leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
              >
                {r.downloadAllAsZip}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={isRefreshing}
              loadingLabel={r.refreshingLabel}
              disabled={isBusy}
              onClick={() => void handleRefreshRoom()}
            >
              {r.refreshButton}
            </Button>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-strong bg-surface px-4 py-6 text-center text-xs text-muted">
            {r.emptyItems}
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => {
              const isGuest = item.authorRole === "guest";
              return (
                <div
                  key={item.id}
                  className={`flex flex-col ${isGuest ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`w-full max-w-full rounded-xl border p-3.5 text-xs shadow-2xs sm:max-w-[85%] ${
                      isGuest
                        ? "border-accent/25 bg-accent-soft/45"
                        : "border-border bg-surface"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={isGuest ? "accent" : "neutral"}
                        size="sm"
                      >
                        {item.authorRole === "host" ? r.hostBadge : r.guestBadge}
                      </Badge>
                      <span className="text-[11px] tabular-nums text-muted">
                        #{item.seq} ·{" "}
                        {item.kind === "file" ? r.fileLabel : r.noteLabel} ·{" "}
                        {formatBytes(item.originalSizeBytes)}
                      </span>
                    </div>

                    {item.kind === "note" ? (
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg">
                        {item.noteText}
                      </p>
                    ) : (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/90 px-3 py-2.5">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="break-all font-mono text-xs font-medium text-fg">
                            {item.filename}
                          </p>
                          <p className="text-[11px] text-muted">
                            {formatBytes(item.originalSizeBytes)}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="w-full sm:w-auto"
                          disabled={isBusy}
                          onClick={() => void handleDownloadFile(item)}
                          leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                        >
                          {t.common.download}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {guestUploadsPaused ? (
        <AlertBanner variant="warning" title={r.uploadsPausedBannerTitle}>
          <p>{r.uploadsPausedBannerBody}</p>
        </AlertBanner>
      ) : (
        <div className="space-y-4 rounded-xl border border-border bg-surface p-4">
          <form
            onSubmit={handlePostNote}
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
          >
            <div className="min-w-0 flex-1">
              <Input
                id="guest-room-note"
                type="text"
                label={r.sendNoteLabel}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder={r.sendNotePlaceholder}
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="md"
              className="w-full sm:w-auto"
              disabled={isBusy || !noteInput.trim()}
              leftIcon={<SendIcon className="h-3.5 w-3.5" />}
            >
              {r.sendNoteButton}
            </Button>
          </form>

          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg-secondary">
                {r.shareFileLabel}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={() => setShowCaptureModal(true)}
              >
                {t.common.takePhotoScan}
              </Button>
            </div>

            <MultiFileDropzone
              inputId="guest-room-file-input"
              files={selectedFiles}
              maxTotalBytes={maxTotalBytes}
              disabled={isBusy}
              onChange={(nextFiles) => {
                setSelectedFiles(nextFiles);
                setErrorMsg(null);
              }}
              onValidationError={(msg) => setErrorMsg(msg)}
              caption={r.dropzoneCaption}
            />

            {selectedFiles.length > 0 && (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={isBusy}
                  onClick={() => void handleUploadFile()}
                >
                  {selectedFiles.length > 1
                    ? formatRecipientMessage(r.uploadFilesButton, {
                        count: selectedFiles.length,
                      })
                    : r.uploadFileButton}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <SecurityDetailsDisclosure
        title={t.common.howProtected}
        summaryHint={t.common.technicalDetails}
        items={[
          { label: t.common.roomId, value: roomId, mono: true },
          {
            label: t.common.encryption,
            value: r.encryptionActiveValue,
          },
        ]}
      />

      <PhoneScanQrModal
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
        title={r.qrTitle}
        description={r.qrDescription}
        targetUrl={qrUrl}
        hasSecretFragment
      />

      <DocumentCaptureModal
        isOpen={showCaptureModal}
        onClose={() => setShowCaptureModal(false)}
        maxBytes={Math.min(maxTotalBytes, 100 * 1024 * 1024)}
        title={r.captureTitle}
        onConfirmFiles={(captured) => {
          if (isBusy) {
            setSelectedFiles((prev) => [...prev, ...captured].slice(0, 50));
            return;
          }
          void handleUploadFiles(captured);
        }}
      />
    </Card>
  );
}
