"use client";

import { useState } from "react";
import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import {
  RevealAckCard,
  type RevealAckConfig,
} from "@/components/reveal/RevealAckCard";
import {
  RevealAttestationCard,
  type RevealAttestationConfig,
} from "@/components/reveal/RevealAttestationCard";
import { SendSomethingBackCallout } from "@/components/reveal/SendSomethingBackCallout";
import { FenceViewCanvas } from "@/components/shared/FenceViewCanvas";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import { WatermarkSvgOverlay } from "@/components/shared/WatermarkSvgOverlay";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  ConfirmModal,
  CopyButton,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
} from "@/components/ui";
import type { BundleFileEntry, TransferMetadata } from "@/lib/crypto";
import { formatRecipientMessage } from "@/lib/i18n/recipient";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatPreviewWatermarkLabel } from "@/lib/privacy/watermark";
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
  const { t } = useRecipientLocale();
  const p = t.reveal.payload;

  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
      <div>
        <Badge variant="accent" size="sm" dot>
          {p.verifiedBadge}
        </Badge>
        <h1 className="mt-3 font-display text-xl font-semibold tracking-[-0.025em] text-fg">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-xs text-muted">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {burnAfterView ? (
          <Badge variant="warning" size="sm">
            {p.deletedAfterViewing}
          </Badge>
        ) : maxDownloads !== null && downloadsRemaining !== null ? (
          <Badge variant={downloadsRemaining === 0 ? "danger" : "neutral"} size="sm">
            {downloadsRemaining === 0
              ? p.finalOpenDeleted
              : formatRecipientMessage(p.opensLeft, {
                  remaining: downloadsRemaining,
                  max: maxDownloads,
                })}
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
  requireFenceView?: boolean;
  revealedAtIso?: string;
  ackConfig: RevealAckConfig | null;
  attestConfig?: RevealAttestationConfig | null;
  showConversionHook?: boolean;
}

export function RevealSecretView({
  transferId,
  secretText,
  metadata,
  burnAfterView,
  maxDownloads,
  downloadsRemaining,
  watermarkPreview = false,
  requireFenceView = false,
  revealedAtIso,
  ackConfig,
  attestConfig = null,
  showConversionHook = false,
}: RevealSecretViewProps) {
  const { t } = useRecipientLocale();
  const p = t.reveal.payload;
  const [showSecret, setShowSecret] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const watermarkLabel = watermarkPreview
    ? formatPreviewWatermarkLabel(transferId, revealedAtIso)
    : null;

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      <RevealedStatusHeader
        title={p.privateMessageTitle}
        burnAfterView={burnAfterView}
        maxDownloads={maxDownloads}
        downloadsRemaining={downloadsRemaining}
      />

      <div className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted">
            {formatRecipientMessage(p.messageSize, {
              size: formatBytes(metadata.originalSizeBytes),
            })}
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
              {showSecret ? t.common.hide : t.common.show}
            </Button>
            <CopyButton
              value={secretText}
              label={t.common.copyToClipboard}
              copiedLabel={t.common.copied}
              sensitive
              autoClearSeconds={30}
              variant="primary"
              size="sm"
              onError={(msg) => setCopyError(msg)}
            />
          </div>
        </div>

        {copyError && <AlertBanner variant="danger">{copyError}</AlertBanner>}

        {showSecret && requireFenceView ? (
          <FenceViewCanvas
            mode="text"
            lines={secretText.split(/\r?\n/)}
            watermarkLabel={watermarkLabel}
          />
        ) : (
          <div className="relative overflow-hidden rounded-xl border border-border bg-canvas">
            <pre
              className={`relative z-0 max-h-96 overflow-auto p-4 font-mono text-sm break-all whitespace-pre-wrap text-fg ${
                showSecret ? "" : "select-none"
              }`}
            >
              {showSecret
                ? secretText
                : "•".repeat(Math.min(Math.max(secretText.length, 16), 48))}
            </pre>
            {showSecret && watermarkLabel && (
              <WatermarkSvgOverlay label={watermarkLabel} />
            )}
          </div>
        )}
      </div>

      {ackConfig && (
        <RevealAckCard transferId={transferId} ackConfig={ackConfig} />
      )}
      {attestConfig && (
        <RevealAttestationCard transferId={transferId} config={attestConfig} />
      )}

      <SecurityDetailsDisclosure
        className="mt-5"
        title={t.common.howProtected}
        summaryHint={t.common.technicalDetails}
        items={[
          { label: p.protectionLabel, value: p.protectionValue },
          { label: p.decryptionLabel, value: p.decryptionValue },
          { label: p.deliveryIdLabel, value: transferId, mono: true },
        ]}
      />

      {showConversionHook && <SendSomethingBackCallout className="mt-4" />}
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
  requireFenceView?: boolean;
  revealedAtIso?: string;
  ackConfig: RevealAckConfig | null;
  attestConfig?: RevealAttestationConfig | null;
  showConversionHook?: boolean;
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
  requireFenceView = false,
  revealedAtIso,
  ackConfig,
  attestConfig = null,
  showConversionHook = false,
  onDownloadEntry,
  onDownloadAll,
  onWipeTempStorage,
}: RevealFilesViewProps) {
  const { t } = useRecipientLocale();
  const p = t.reveal.payload;
  const [previewEntry, setPreviewEntry] = useState<BundleFileEntry | null>(
    null,
  );
  const [confirmWipeOpen, setConfirmWipeOpen] = useState(false);
  const watermarkLabel = watermarkPreview
    ? formatPreviewWatermarkLabel(transferId, revealedAtIso)
    : null;

  const formattedSize = formatBytes(metadata.originalSizeBytes);

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      <RevealedStatusHeader
        title={
          files.length === 1
            ? p.singleFileReady
            : formatRecipientMessage(p.multiFilesReady, { count: files.length })
        }
        subtitle={formatRecipientMessage(
          storage === "opfs" ? p.opfsSubtitle : p.ramSubtitle,
          { size: formattedSize },
        )}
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
                onClick={() => setConfirmWipeOpen(true)}
              >
                {p.wipeTempStorage}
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
                {formatRecipientMessage(t.common.saveAllFiles, {
                  count: files.length,
                })}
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

      <ul className="mt-6 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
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
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-canvas/60"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-sm font-medium text-fg">
                  {entry.name}
                </p>
                <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted">
                  {formatBytes(entry.size)}
                  {canPreview
                    ? formatRecipientMessage(p.previewableSuffix, {
                        label: previewInfo.label,
                      })
                    : ""}
                </p>
              </div>

              <div className="flex w-full flex-col gap-2 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
                {canPreview && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full sm:w-auto"
                    onClick={() => setPreviewEntry(entry)}
                    leftIcon={<EyeIcon className="h-3.5 w-3.5" />}
                  >
                    {t.common.safePreview}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="w-full sm:w-auto"
                  onClick={() => onDownloadEntry(entry)}
                  leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
                >
                  {t.common.saveFile}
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
        fenceView={requireFenceView}
        onClose={() => setPreviewEntry(null)}
        onDownload={onDownloadEntry}
      />

      <ConfirmModal
        isOpen={confirmWipeOpen}
        onClose={() => setConfirmWipeOpen(false)}
        onConfirm={() => {
          setConfirmWipeOpen(false);
          onWipeTempStorage();
        }}
        variant="danger"
        eyebrow="Temporary file cleanup"
        title="Remove temporary file now?"
        description="This permanently removes the decrypted file saved in temporary browser storage and closes access on this tab."
        confirmLabel={p.wipeTempStorage}
      />

      {ackConfig && (
        <RevealAckCard transferId={transferId} ackConfig={ackConfig} />
      )}
      {attestConfig && (
        <RevealAttestationCard transferId={transferId} config={attestConfig} />
      )}

      <SecurityDetailsDisclosure
        className="mt-5"
        title={t.common.howProtected}
        summaryHint={t.common.technicalDetails}
        items={[
          { label: p.protectionLabel, value: p.protectionValue },
          { label: p.decryptionLabel, value: p.decryptionValue },
          { label: p.deliveryIdLabel, value: transferId, mono: true },
        ]}
      />

      {showConversionHook && <SendSomethingBackCallout className="mt-4" />}
    </Card>
  );
}
