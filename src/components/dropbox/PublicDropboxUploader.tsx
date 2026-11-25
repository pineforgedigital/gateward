"use client";

import { useState } from "react";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CheckCircleIcon,
  Input,
  ProgressBar,
  ShieldIcon,
  Textarea,
} from "@/components/ui";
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
  indeterminate?: boolean;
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
      <Card padding="lg">
        <Badge variant="neutral" size="sm">
          Dropbox Unavailable
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">
          No longer accepting submissions
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          This dropbox is no longer available. It may have expired, reached its
          submission limit, or been closed by the sender.
        </p>
      </Card>
    );
  }

  const activeDropbox = dropbox;
  const intakeFields = activeDropbox.intakeSchema ?? [];
  const totalSelectedBytes = selectedFiles.reduce((sum, f) => sum + f.size, 0);
  const isQuorum =
    Boolean(activeDropbox.isTeam) &&
    activeDropbox.quorumThreshold !== null &&
    activeDropbox.quorumThreshold !== undefined &&
    activeDropbox.quorumThreshold >= 2;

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
      label: "Solving browser Proof-of-Work challenge off main thread...",
      indeterminate: true,
    });

    const mtk = generateMasterTransferKey();
    try {
      const powHeaders = await buildPowHeaders("dropbox_init");

      setProgress({
        completedChunks: 0,
        totalChunks: chunkCount,
        label: "Initializing encrypted upload slot...",
        indeterminate: true,
      });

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

      setProgress({
        completedChunks: 0,
        totalChunks: chunkCount,
        label: `Encrypting & uploading chunks (0/${chunkCount})...`,
      });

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
      <Card variant="accent" padding="lg">
        <div className="flex items-center gap-2">
          <Badge variant="accent" size="sm" dot>
            {isQuorum
              ? `${activeDropbox.quorumThreshold}-of-${activeDropbox.recipients?.length ?? "?"} Shamir Quorum + X25519`
              : "X25519 + AES-256-GCM DELIVERED"}
          </Badge>
        </div>
        <div className="mt-3 flex items-center gap-2.5">
          <CheckCircleIcon className="h-5 w-5 shrink-0 text-accent" />
          <h1 className="text-xl font-semibold text-fg sm:text-2xl">
            File encrypted &amp; delivered
          </h1>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
          Your payload was encrypted locally in your browser to the dropbox
          recipient keys before upload. Neither Gateward nor storage servers can
          read it.
        </p>

        <dl className="mt-6 grid gap-3 rounded-md border border-border bg-surface-subtle p-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-mono text-muted uppercase">Dropbox</dt>
            <dd className="mt-1 font-medium text-fg">{activeDropbox.title}</dd>
          </div>
          <div>
            <dt className="font-mono text-muted uppercase">Delivery ID</dt>
            <dd className="mt-1 font-mono break-all text-fg">
              {deliveredTransferId}
            </dd>
          </div>
        </dl>

        <div className="mt-6 border-t border-border pt-5">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => setDeliveredTransferId(null)}
          >
            Send Another File
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card padding="lg">
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="border-b border-border pb-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent" size="sm" dot>
              Encrypted File Request
            </Badge>
            {isQuorum ? (
              <Badge variant="info" size="sm">
                {activeDropbox.quorumThreshold}-of-
                {activeDropbox.recipients?.length ?? "?"} Shamir Quorum Policy
              </Badge>
            ) : activeDropbox.isTeam && activeDropbox.recipients ? (
              <Badge variant="neutral" size="sm">
                Team X25519 ({activeDropbox.recipients.length}{" "}
                {activeDropbox.recipients.length === 1 ? "member" : "members"})
              </Badge>
            ) : (
              <Badge variant="neutral" size="sm">
                Personal X25519
              </Badge>
            )}
          </div>

          <h1 className="mt-3 text-xl font-semibold text-fg sm:text-2xl">
            {activeDropbox.title}
          </h1>

          <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
            No account required. Files and intake answers encrypt locally in
            your browser using X25519 + AES-256-GCM before upload
            {activeDropbox.isTeam && activeDropbox.recipients
              ? ` (wrapped independently for ${activeDropbox.recipients.length} active team ${
                  activeDropbox.recipients.length === 1 ? "member" : "members"
                }${isQuorum ? `; ${activeDropbox.quorumThreshold} approvals required to decrypt` : ""})`
              : ""}
            . Max size:{" "}
            <span className="font-mono font-medium text-fg">
              {formatBytes(activeDropbox.maxSizeBytes)}
            </span>
            .
          </p>
        </div>

        {intakeFields.length > 0 && (
          <div className="space-y-4 rounded-md border border-border bg-surface-subtle p-4">
            <p className="font-mono text-[11px] font-medium tracking-wider text-muted uppercase">
              Encrypted Intake Prompts (Zero-Knowledge)
            </p>
            {intakeFields.map((field) => {
              const inputId = `intake-${field.key}`;
              const val = intakeValues[field.key] ?? "";
              if (field.kind === "textarea") {
                return (
                  <Textarea
                    key={field.key}
                    id={inputId}
                    label={field.label}
                    required={field.required}
                    rows={3}
                    maxLength={MAX_INTAKE_VALUE_CHARS}
                    disabled={isUploading}
                    value={val}
                    onChange={(e) =>
                      setIntakeValues((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                  />
                );
              }
              return (
                <Input
                  key={field.key}
                  id={inputId}
                  type="text"
                  label={field.label}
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
                />
              );
            })}
          </div>
        )}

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

        {progress && (
          <div
            className="rounded-md border border-border bg-surface-subtle p-4"
            aria-live="polite"
          >
            <ProgressBar
              label={progress.label}
              value={progress.completedChunks}
              max={Math.max(1, progress.totalChunks)}
              indeterminate={progress.indeterminate}
            />
          </div>
        )}

        {errorMessage && (
          <AlertBanner variant="danger">{errorMessage}</AlertBanner>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted">
            <ShieldIcon className="h-3.5 w-3.5 text-accent" />
            <span>Auto-expires 24h after upload</span>
          </span>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={isUploading}
            loadingLabel="Encrypting & Uploading..."
            disabled={selectedFiles.length === 0 || isUploading}
          >
            Encrypt &amp; Deliver
          </Button>
        </div>
      </form>
    </Card>
  );
}
