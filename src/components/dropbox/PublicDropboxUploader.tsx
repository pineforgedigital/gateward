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
  encryptMetadata,
  fromBlob,
  fromBlobs,
  generateMasterTransferKey,
  type IntakeResponseEntry,
  MAX_INTAKE_VALUE_CHARS,
  type TransferMetadata,
  wrapMtkForRecipient,
  wrapMtkForRecipients,
  wrapQuorumSharesForRecipients,
} from "@/lib/crypto";
import type { DropboxIntakeField } from "@/lib/dropboxes/validation";
import { buildPowHeaders } from "@/lib/security/pow-client";
import { formatBytes } from "@/lib/transfers/format";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

export interface PublicDropboxInfo {
  id: string;
  title: string;
  isTeam?: boolean;
  organizationName?: string | null;
  quorumThreshold?: number | null;
  maxSizeBytes: number;
  intakeSchema?: DropboxIntakeField[] | null;
  expiresAt: string;
  ownerPublicKey: string | null;
  ownerKeyVersion?: number | null;
  recipients?:
    | { userId: string; publicKey: string; keyVersion?: number }[]
    | null;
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
  const [intakeValues, setIntakeValues] = useState<Record<string, string>>({});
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
  const intakeFields = activeDropbox.intakeSchema ?? [];
  const totalSelectedBytes = selectedFiles.reduce((sum, f) => sum + f.size, 0);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedFiles.length === 0 || isUploading) return;

    const intakeResponses: IntakeResponseEntry[] = [];
    for (const field of intakeFields) {
      const value = (intakeValues[field.key] ?? "").trim();
      if (field.required && value.length === 0) {
        setErrorMessage(`Required field "${field.label}" cannot be empty.`);
        return;
      }
      if (value.length > 0) {
        intakeResponses.push({
          key: field.key,
          label: field.label,
          value,
        });
      }
    }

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
            ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
          }
        : {
            ...buildBundleManifest(selectedFiles, CHUNK_SIZE_BYTES),
            ...(intakeResponses.length > 0 ? { intakeResponses } : {}),
          };
    const chunkCount = metadata.chunkCount;

    setProgress({
      completedChunks: 0,
      totalChunks: chunkCount,
      label: "Initializing encrypted upload slot...",
    });

    const mtk = generateMasterTransferKey();
    try {
      const powHeaders = await buildPowHeaders("dropbox_init");
      const initRes = await fetch(`/api/dropboxes/${activeDropbox.id}/init`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...powHeaders,
        },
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
        quorum_threshold?: number | null;
        owner_key_version?: number | null;
        recipients?: {
          user_id: string;
          public_key: string;
          key_version?: number;
        }[];
      };

      if (initData.upload_urls.length !== chunkCount) {
        throw new Error("Server returned an unexpected upload URL count.");
      }

      const transferKeysPromise = deriveTransferKeys(mtk, initData.transfer_uuid);
      const effectiveQuorumThreshold =
        initData.quorum_threshold ?? activeDropbox.quorumThreshold ?? null;

      let personalWrap: Awaited<ReturnType<typeof wrapMtkForRecipient>> | null =
        null;
      let teamEnvelopes:
        | Awaited<ReturnType<typeof wrapMtkForRecipients>>
        | null = null;
      let quorumEnvelopes:
        | Awaited<ReturnType<typeof wrapQuorumSharesForRecipients>>
        | null = null;

      if (activeDropbox.isTeam) {
        const recipients =
          initData.recipients && initData.recipients.length > 0
            ? initData.recipients.map((r) => ({
                userId: r.user_id,
                publicKey: decodeBase64Url(r.public_key),
                ...(r.key_version !== undefined
                  ? { keyVersion: r.key_version }
                  : {}),
              }))
            : (activeDropbox.recipients ?? []).map((r) => ({
                userId: r.userId,
                publicKey: decodeBase64Url(r.publicKey),
                ...(r.keyVersion !== undefined
                  ? { keyVersion: r.keyVersion }
                  : {}),
              }));
        if (effectiveQuorumThreshold !== null && effectiveQuorumThreshold >= 2) {
          quorumEnvelopes = await wrapQuorumSharesForRecipients(
            mtk,
            recipients,
            effectiveQuorumThreshold,
            initData.transfer_uuid,
          );
        } else {
          teamEnvelopes = await wrapMtkForRecipients(
            mtk,
            recipients,
            initData.transfer_uuid,
          );
        }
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
          ? fromBlob(selectedFiles[0]!)
          : fromBlobs(selectedFiles);

      await uploadEncryptedChunksParallel({
        source: payloadSource,
        payloadKey: transferKeys.payloadKey,
        transferUuid: initData.transfer_uuid,
        chunkCount,
        uploadUrls: initData.upload_urls,
        onProgress: ({ completedChunks, totalChunks }) => {
          setProgress({
            completedChunks,
            totalChunks,
            label: `Encrypting & uploading chunks (${completedChunks}/${totalChunks})...`,
          });
        },
      });

      const resolvedOwnerKeyVersion =
        initData.owner_key_version ?? activeDropbox.ownerKeyVersion ?? undefined;

      const completeRes = await fetch(
        `/api/dropboxes/${activeDropbox.id}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transfer_uuid: initData.transfer_uuid,
            ...(quorumEnvelopes
              ? {
                  recipient_envelopes: quorumEnvelopes.map((env) => ({
                    user_id: env.userId,
                    share_index: env.shareIndex,
                    ...(env.keyVersion !== undefined
                      ? { recipient_key_version: env.keyVersion }
                      : {}),
                    ephemeral_public_key: encodeBase64Url(
                      env.ephemeralPublicKey,
                    ),
                    wrapped_mtk: encodeBase64Url(env.wrappedShare),
                  })),
                }
              : teamEnvelopes
                ? {
                    recipient_envelopes: teamEnvelopes.map((env) => ({
                      user_id: env.userId,
                      ...(env.keyVersion !== undefined
                        ? { recipient_key_version: env.keyVersion }
                        : {}),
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
                    ...(resolvedOwnerKeyVersion !== undefined
                      ? { recipient_key_version: resolvedOwnerKeyVersion }
                      : {}),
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
      setIntakeValues({});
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
        {activeDropbox.quorumThreshold && activeDropbox.quorumThreshold >= 2 && (
          <p className="mt-2 inline-flex rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] text-sky-300">
            {activeDropbox.quorumThreshold}-of-
            {activeDropbox.recipients?.length ?? "?"} Shamir Quorum Policy · M
            approvals required to decrypt
          </p>
        )}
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

      {intakeFields.length > 0 && (
        <div className="mt-6 space-y-4 rounded-md border border-border bg-canvas p-4">
          <p className="font-mono text-xs text-muted uppercase">
            Encrypted Intake Prompts (Zero-Knowledge)
          </p>
          {intakeFields.map((field) => {
            const inputId = `intake-${field.key}`;
            const val = intakeValues[field.key] ?? "";
            return (
              <div key={field.key}>
                <label
                  htmlFor={inputId}
                  className="block text-xs font-medium text-zinc-200"
                >
                  {field.label}
                  {field.required && (
                    <span className="ml-1 text-danger">*</span>
                  )}
                </label>
                {field.kind === "textarea" ? (
                  <textarea
                    id={inputId}
                    rows={3}
                    required={field.required}
                    maxLength={MAX_INTAKE_VALUE_CHARS}
                    disabled={isUploading}
                    value={val}
                    onChange={(e) =>
                      setIntakeValues((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    className="mt-1.5 w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-zinc-100 focus:border-accent focus:outline-none"
                  />
                ) : (
                  <input
                    id={inputId}
                    type="text"
                    required={field.required}
                    maxLength={MAX_INTAKE_VALUE_CHARS}
                    disabled={isUploading}
                    value={val}
                    onChange={(e) =>
                      setIntakeValues((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    className="mt-1.5 w-full rounded-md border border-border bg-surface px-3 py-2 text-xs text-zinc-100 focus:border-accent focus:outline-none"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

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
