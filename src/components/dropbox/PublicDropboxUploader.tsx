"use client";

import { useState } from "react";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import {
  buildBundleManifest,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  decodeBase64Url,
  deriveTransferKeys,
  encodeBase64Url,
  encryptChunks,
  encryptMetadata,
  fromBlobs,
  generateMasterTransferKey,
  type TransferMetadata,
  wrapMtkForRecipient,
  wrapMtkForRecipients,
} from "@/lib/crypto";
import { formatBytes } from "@/lib/transfers/format";

export interface PublicDropboxInfo {
  id: string;
  title: string;
  isTeam?: boolean;
  organizationName?: string | null;
  maxSizeBytes: number;
  expiresAt: string;
  ownerPublicKey: string | null;
  recipients?: { userId: string; publicKey: string }[] | null;
}

interface UploadProgress {
  completedChunks: number;
  totalChunks: number;
  label: string;
}

interface PublicDropboxUploaderProps {
  dropbox: PublicDropboxInfo | null;
}

export function PublicDropboxUploader({ dropbox }: PublicDropboxUploaderProps) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deliveredTransferId, setDeliveredTransferId] = useState<string | null>(
    null,
  );

  if (!dropbox) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8">
        <p className="font-mono text-xs tracking-widest text-muted uppercase">
          Dropbox Unavailable
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-50">
          No longer accepting submissions
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400">
          This dropbox is no longer available. It may have expired, reached its
          submission limit, or been closed by the sender.
        </p>
      </div>
    );
  }

  const activeDropbox = dropbox;
  const totalSelectedBytes = selectedFiles.reduce((sum, f) => sum + f.size, 0);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedFiles.length === 0 || isUploading) return;

    setIsUploading(true);
    setErrorMessage(null);

    const metadata: TransferMetadata =
      selectedFiles.length === 1
        ? {
            version: 1,
            kind: "file",
            filename: selectedFiles[0]!.name,
            mimeType: selectedFiles[0]!.type || "application/octet-stream",
            originalSizeBytes: selectedFiles[0]!.size,
            chunkCount: calculateChunkCount(selectedFiles[0]!.size),
            chunkSizeBytes: CHUNK_SIZE_BYTES,
          }
        : buildBundleManifest(selectedFiles, CHUNK_SIZE_BYTES);
    const chunkCount = metadata.chunkCount;

    setProgress({
      completedChunks: 0,
      totalChunks: chunkCount,
      label: "Initializing encrypted upload slot...",
    });

    const mtk = generateMasterTransferKey();
    try {
      const initRes = await fetch(`/api/dropboxes/${activeDropbox.id}/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chunk_count: chunkCount,
          total_size_bytes: totalSelectedBytes,
        }),
      });

      if (!initRes.ok) {
        const err = (await initRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? "Unable to initialize inbound dropbox upload.",
        );
      }

      const initData = (await initRes.json()) as {
        transfer_uuid: string;
        upload_urls: string[];
        recipients?: { user_id: string; public_key: string }[];
      };

      if (initData.upload_urls.length !== chunkCount) {
        throw new Error("Server returned an unexpected upload URL count.");
      }

      const transferKeysPromise = deriveTransferKeys(mtk, initData.transfer_uuid);

      let personalWrap: Awaited<ReturnType<typeof wrapMtkForRecipient>> | null =
        null;
      let teamEnvelopes:
        | Awaited<ReturnType<typeof wrapMtkForRecipients>>
        | null = null;

      if (activeDropbox.isTeam) {
        const recipients =
          initData.recipients && initData.recipients.length > 0
            ? initData.recipients.map((r) => ({
                userId: r.user_id,
                publicKey: decodeBase64Url(r.public_key),
              }))
            : (activeDropbox.recipients ?? []).map((r) => ({
                userId: r.userId,
                publicKey: decodeBase64Url(r.publicKey),
              }));
        teamEnvelopes = await wrapMtkForRecipients(
          mtk,
          recipients,
          initData.transfer_uuid,
        );
      } else {
        if (!activeDropbox.ownerPublicKey) {
          throw new Error("Dropbox owner public key is missing.");
        }
        personalWrap = await wrapMtkForRecipient(
          mtk,
          decodeBase64Url(activeDropbox.ownerPublicKey),
          initData.transfer_uuid,
        );
      }

      const transferKeys = await transferKeysPromise;

      const encryptedMetadata = await encryptMetadata(
        metadata,
        transferKeys.metadataKey,
        initData.transfer_uuid,
      );

      const payloadSource =
        selectedFiles.length === 1
          ? selectedFiles[0]!
          : fromBlobs(selectedFiles);

      for await (const chunk of encryptChunks(payloadSource, {
        payloadKey: transferKeys.payloadKey,
        transferUuid: initData.transfer_uuid,
      })) {
        const putUrl = initData.upload_urls[chunk.chunkIndex];
        if (!putUrl) {
          throw new Error(`Missing upload URL for chunk ${chunk.chunkIndex}.`);
        }

        setProgress({
          completedChunks: chunk.chunkIndex,
          totalChunks: chunk.totalChunks,
          label: `Encrypting to recipient's public key — chunk ${chunk.chunkIndex + 1} of ${chunk.totalChunks}...`,
        });

        const putRes = await fetch(putUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: chunk.ciphertext,
        });

        if (!putRes.ok) {
          throw new Error(
            `Chunk ${chunk.chunkIndex + 1} upload failed (HTTP ${putRes.status}).`,
          );
        }

        setProgress({
          completedChunks: chunk.chunkIndex + 1,
          totalChunks: chunk.totalChunks,
          label: `Encrypted & uploaded chunk ${chunk.chunkIndex + 1} of ${chunk.totalChunks}`,
        });
      }

      const completeRes = await fetch(
        `/api/dropboxes/${activeDropbox.id}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transfer_uuid: initData.transfer_uuid,
            ...(teamEnvelopes
              ? {
                  recipient_envelopes: teamEnvelopes.map((env) => ({
                    user_id: env.userId,
                    ephemeral_public_key: encodeBase64Url(
                      env.ephemeralPublicKey,
                    ),
                    wrapped_mtk: encodeBase64Url(env.wrappedMtk),
                  })),
                }
              : {
                  ephemeral_public_key: encodeBase64Url(
                    personalWrap!.ephemeralPublicKey,
                  ),
                  wrapped_mtk: encodeBase64Url(personalWrap!.wrappedMtk),
                }),
            encrypted_metadata: encodeBase64Url(encryptedMetadata),
          }),
        },
      );

      if (!completeRes.ok) {
        const err = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to finalize encrypted delivery.");
      }

      setDeliveredTransferId(initData.transfer_uuid);
      setSelectedFiles([]);
      setProgress(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unexpected encryption or upload error.",
      );
      setProgress(null);
    } finally {
      mtk.fill(0);
      setIsUploading(false);
    }
  }

  if (deliveredTransferId) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8">
        <span className="inline-flex rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-xs text-accent">
          X25519 + AES-256-GCM DELIVERED
        </span>
        <h1 className="mt-3 text-xl font-semibold text-zinc-50 sm:text-2xl">
          File encrypted &amp; delivered
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          Your file was encrypted locally in your browser to the dropbox
          owner&apos;s X25519 public key before upload. Neither Gateward nor
          storage servers can read it.
        </p>

        <dl className="mt-6 grid gap-3 rounded-md border border-border bg-canvas p-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-mono text-muted uppercase">Dropbox</dt>
            <dd className="mt-1 font-medium text-zinc-100">
              {activeDropbox.title}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-muted uppercase">Delivery ID</dt>
            <dd className="mt-1 font-mono text-zinc-200">
              {deliveredTransferId}
            </dd>
          </div>
        </dl>

        <div className="mt-6 border-t border-border pt-5">
          <button
            type="button"
            onClick={() => setDeliveredTransferId(null)}
            className="rounded-md border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500"
          >
            Send Another File
          </button>
        </div>
      </div>
    );
  }

  const percent =
    progress && progress.totalChunks > 0
      ? Math.round((progress.completedChunks / progress.totalChunks) * 100)
      : 0;

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-lg border border-border bg-surface p-6 sm:p-8"
    >
      <div className="border-b border-border pb-5">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Encrypted File Request
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          {activeDropbox.title}
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          No account required. Files are encrypted locally in your browser
          using X25519 + AES-256-GCM before upload
          {activeDropbox.isTeam && activeDropbox.recipients
            ? ` (wrapped independently for ${activeDropbox.recipients.length} active team ${activeDropbox.recipients.length === 1 ? "member" : "members"})`
            : ""}
          . Max size:{" "}
          <span className="font-mono text-zinc-200">
            {formatBytes(activeDropbox.maxSizeBytes)}
          </span>
          .
        </p>
      </div>

      <div className="mt-6">
        <MultiFileDropzone
          inputId="dropbox-file-input"
          files={selectedFiles}
          maxTotalBytes={activeDropbox.maxSizeBytes}
          disabled={isUploading}
          onChange={(nextFiles) => {
            setSelectedFiles(nextFiles);
            setErrorMessage(null);
          }}
          onValidationError={(msg) => setErrorMessage(msg)}
          caption="Encrypted in 5 MiB chunks directly in browser RAM (single file or up to 50 bundled files)"
        />
      </div>

      {progress && (
        <div
          className="mt-6 rounded-md border border-border bg-canvas p-4"
          aria-live="polite"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-200">{progress.label}</span>
            <span className="font-mono text-accent">{percent}%</span>
          </div>
          <progress
            value={percent}
            max={100}
            aria-label={progress.label}
            className="gw-progress mt-2.5 block"
          />
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-5 rounded-md border border-danger/40 bg-danger/10 p-3.5 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
        <span className="font-mono text-xs text-muted">
          Auto-expires 24h after upload
        </span>
        <button
          type="submit"
          disabled={selectedFiles.length === 0 || isUploading}
          className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isUploading ? "Encrypting & Uploading..." : "Encrypt & Deliver"}
        </button>
      </div>
    </form>
  );
}
