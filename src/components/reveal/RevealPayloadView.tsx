"use client";

import { useState } from "react";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import { WatermarkSvgOverlay } from "@/components/shared/WatermarkSvgOverlay";
import { formatPreviewWatermarkLabel } from "@/lib/privacy/watermark";
import {
  RevealAckCard,
  type RevealAckConfig,
} from "@/components/reveal/RevealAckCard";
import {
  RevealAttestationCard,
  type RevealAttestationConfig,
} from "@/components/reveal/RevealAttestationCard";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CopyButton,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
} from "@/components/ui";
import type { BundleFileEntry, TransferMetadata } from "@/lib/crypto";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";

interface RevealedStatusHeaderProps {
  title: string;
  subtitle?: string;
  burnAfterView: boolean;
  maxDownloads: number | null;
  downloadsRemaining: number | null;
  actions?: React.ReactNode;
}

function RevealedStatusHeader({
  title,
  subtitle,
  burnAfterView,
  maxDownloads,
  downloadsRemaining,
  actions,
}: RevealedStatusHeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
      <div>
        <Badge variant="accent" size="sm" dot>
          AES-256-GCM integrity verified
        </Badge>
        <h1 className="mt-3 text-xl font-semibold text-fg">{title}</h1>
        {subtitle && (
          <p className="mt-1 font-mono text-xs text-muted">{subtitle}</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {burnAfterView ? (
          <Badge variant="warning" size="sm">
            BURNED ON REVEAL
          </Badge>
        ) : maxDownloads !== null && downloadsRemaining !== null ? (
          <Badge variant={downloadsRemaining === 0 ? "danger" : "neutral"} size="sm">
            {downloadsRemaining === 0
              ? "FINAL DOWNLOAD — BURNED"
              : `${downloadsRemaining} OF ${maxDownloads} LEFT`}
          </Badge>
        ) : null}
        {actions}
      </div>
    </div>
  );
}

interface RevealSecretViewProps {
  transferId: string;
  secretText: string;
  metadata: TransferMetadata;
  burnAfterView: boolean;
  maxDownloads: number | null;
  downloadsRemaining: number | null;
  watermarkPreview?: boolean;
  revealedAtIso?: string;
  ackConfig: RevealAckConfig | null;
  attestConfig?: RevealAttestationConfig | null;
}

export function RevealSecretView({
  transferId,
  secretText,
  metadata,
  burnAfterView,
  maxDownloads,
  downloadsRemaining,
  watermarkPreview = false,
  revealedAtIso,
  ackConfig,
  attestConfig = null,
}: RevealSecretViewProps) {
  const [showSecret, setShowSecret] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const watermarkLabel = watermarkPreview
    ? formatPreviewWatermarkLabel(transferId, revealedAtIso)
    : null;

  return (
    <Card padding="lg">
      <RevealedStatusHeader
        title="Decrypted Secret"
        burnAfterView={burnAfterView}
        maxDownloads={maxDownloads}
        downloadsRemaining={downloadsRemaining}
      />

      <div className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs text-muted uppercase">
            Plaintext ({formatBytes(metadata.originalSizeBytes)})
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setShowSecret((prev) => !prev)}
              leftIcon={
                showSecret ? (
                  <EyeOffIcon className="h-3.5 w-3.5" />
                ) : (
                  <EyeIcon className="h-3.5 w-3.5" />
                )
              }
            >
              {showSecret ? "Hide" : "Show"}
            </Button>
            <CopyButton
              value={secretText}
              label="Copy to Clipboard"
              copiedLabel="Copied"
              sensitive
              autoClearSeconds={30}
              variant="primary"
              size="sm"
              onError={(msg) => setCopyError(msg)}
            />
          </div>
        </div>

        {copyError && <AlertBanner variant="danger">{copyError}</AlertBanner>}

        <div className="relative overflow-hidden rounded-md border border-border bg-surface-subtle">
          <pre className="relative z-0 max-h-96 overflow-auto p-4 font-mono text-sm break-all whitespace-pre-wrap text-fg">
            {showSecret
              ? secretText
              : "•".repeat(Math.min(Math.max(secretText.length, 16), 48))}
          </pre>
          {showSecret && watermarkLabel && (
            <WatermarkSvgOverlay label={watermarkLabel} />
          )}
        </div>
      </div>

      {ackConfig && (
        <RevealAckCard transferId={transferId} ackConfig={ackConfig} />
      )}
      {attestConfig && (
        <RevealAttestationCard transferId={transferId} config={attestConfig} />
      )}
    </Card>
  );
}

interface RevealFilesViewProps {
  transferId: string;
  storage: "ram" | "opfs";
  files: BundleFileEntry[];
  chunks: Uint8Array<ArrayBuffer>[] | null;
  opfsWarning: string | null;
  metadata: TransferMetadata;
  burnAfterView: boolean;
  maxDownloads: number | null;
  downloadsRemaining: number | null;
  watermarkPreview?: boolean;
  revealedAtIso?: string;
  ackConfig: RevealAckConfig | null;
  attestConfig?: RevealAttestationConfig | null;
  onDownloadEntry: (entry: BundleFileEntry) => void;
  onDownloadAll: () => void;
  onWipeTempStorage: () => void;
}

export function RevealFilesView({
  transferId,
  storage,
  files,
  chunks,
  opfsWarning,
  metadata,
  burnAfterView,
  maxDownloads,
  downloadsRemaining,
  watermarkPreview = false,
  revealedAtIso,
  ackConfig,
  attestConfig = null,
  onDownloadEntry,
  onDownloadAll,
  onWipeTempStorage,
}: RevealFilesViewProps) {
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );
  const watermarkLabel = watermarkPreview
    ? formatPreviewWatermarkLabel(transferId, revealedAtIso)
    : null;

  return (
    <Card padding="lg">
      <RevealedStatusHeader
        title={
          files.length === 1
            ? "File Decrypted in RAM"
            : `Encrypted Bundle Decrypted (${files.length} files)`
        }
        subtitle={`Total size: ${formatBytes(metadata.originalSizeBytes)} · ${
          storage === "opfs"
            ? "Streamed via OPFS Web Worker (~25 MiB peak RAM)"
            : "Held in browser RAM only"
        }`}
        burnAfterView={burnAfterView}
        maxDownloads={maxDownloads}
        downloadsRemaining={downloadsRemaining}
        actions={
          <>
            {storage === "opfs" && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={onWipeTempStorage}
              >
                Wipe OPFS Temp File
              </Button>
            )}
            {files.length > 1 && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={onDownloadAll}
                leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
              >
                Download All ({files.length})
              </Button>
            )}
          </>
        }
      />

      {opfsWarning && (
        <AlertBanner variant="warning" className="mt-4">
          {opfsWarning}
        </AlertBanner>
      )}

      <ul className="mt-6 divide-y divide-border rounded-md border border-border bg-surface-subtle">
        {files.map((entry, idx) => {
          const previewInfo = classifyPreviewableFile(
            entry.name,
            entry.mimeType,
            entry.size,
          );
          const canPreview =
            chunks !== null && previewInfo.kind !== "unsupported";

          return (
            <li
              key={`${entry.name}-${entry.byteOffset}-${idx}`}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-mono text-sm font-medium text-fg">
                  {entry.name}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-muted">
                  {formatBytes(entry.size)}
                  {canPreview ? ` · ${previewInfo.label} previewable` : ""}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {canPreview && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setPreviewEntry(entry)}
                    leftIcon={<EyeIcon className="h-3.5 w-3.5" />}
                  >
                    Preview in RAM
                  </Button>
                )}
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => onDownloadEntry(entry)}
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                >
                  {storage === "opfs" ? "Save Decrypted File" : "Download"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <FilePreviewModal
        file={chunks !== null ? previewEntry : null}
        decryptedChunks={chunks}
        watermarkLabel={watermarkLabel}
        onClose={() => setPreviewEntry(null)}
        onDownload={onDownloadEntry}
      />

      {ackConfig && (
        <RevealAckCard transferId={transferId} ackConfig={ackConfig} />
      )}
      {attestConfig && (
        <RevealAttestationCard transferId={transferId} config={attestConfig} />
      )}
    </Card>
  );
}
