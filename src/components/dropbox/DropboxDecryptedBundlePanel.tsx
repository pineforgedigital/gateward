"use client";

import type { DecryptedDropboxBundle } from "@/components/dropbox/types";
import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
} from "@/components/ui";
import type { BundleFileEntry } from "@/lib/crypto";
import { validateRenamePattern } from "@/lib/dropboxes/rename-pattern";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";

interface DropboxDecryptedBundlePanelProps {
  keysUnlocked: boolean;
  decryptedBundle: DecryptedDropboxBundle | null;
  previewEntry: BundleFileEntry | null;
  autoRenameEnabled?: boolean;
  activeRenamePattern?: string | null;
  resolvedDownloadNames?: readonly string[];
  onToggleAutoRename?: (enabled: boolean) => void;
  onCustomRenamePatternChange?: (pattern: string) => void;
  onSelectPreview: (entry: BundleFileEntry | null) => void;
  onDownloadEntry: (entry: BundleFileEntry, index?: number) => void;
  onDownloadAll: () => void;
  onWipeRam: () => void;
}

export function DropboxDecryptedBundlePanel({
  keysUnlocked,
  decryptedBundle,
  previewEntry,
  autoRenameEnabled = true,
  activeRenamePattern = null,
  resolvedDownloadNames = [],
  onToggleAutoRename,
  onCustomRenamePatternChange,
  onSelectPreview,
  onDownloadEntry,
  onDownloadAll,
  onWipeRam,
}: DropboxDecryptedBundlePanelProps) {
  const renameValidation = validateRenamePattern(activeRenamePattern);

  return (
    <>
      {keysUnlocked && decryptedBundle && (
        <Card className="border-accent/40">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-accent">
                Verified end-to-end · {decryptedBundle.files.length}{" "}
                {decryptedBundle.files.length === 1 ? "file" : "files"} open (
                {formatBytes(decryptedBundle.totalSizeBytes)})
              </p>
              <CardTitle className="mt-0.5 font-mono text-xs text-muted">
                Delivery {decryptedBundle.transferId}
              </CardTitle>
            </div>
            <div className="flex items-center gap-2">
              {decryptedBundle.files.length > 1 && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={onDownloadAll}
                >
                  Save all files
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onWipeRam}
              >
                Clear from memory
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-3">
            {decryptedBundle.intakeResponses &&
              decryptedBundle.intakeResponses.length > 0 && (
                <dl className="grid gap-3 rounded-md border border-border bg-canvas p-3.5 text-xs sm:grid-cols-2">
                  {decryptedBundle.intakeResponses.map((resp) => (
                    <div key={resp.key}>
                      <dt className="text-[11px] font-medium text-muted">
                        {resp.label}
                      </dt>
                      <dd className="mt-0.5 whitespace-pre-wrap text-fg">
                        {resp.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

            {onToggleAutoRename && onCustomRenamePatternChange && (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-subtle p-3 sm:flex-row sm:items-end sm:justify-between">
                <Checkbox
                  label="Auto-rename downloaded files in your browser"
                  description="Cleans up messy client filenames locally before saving to your computer."
                  checked={autoRenameEnabled}
                  onChange={(e) => onToggleAutoRename(e.target.checked)}
                />
                {autoRenameEnabled && (
                  <Input
                    id="decrypt-rename-pattern"
                    type="text"
                    maxLength={80}
                    value={activeRenamePattern ?? ""}
                    onChange={(e) =>
                      onCustomRenamePatternChange(e.target.value)
                    }
                    label="Filename format (advanced)"
                    placeholder="{slot}_{date}_{index}"
                    error={
                      !renameValidation.ok ? renameValidation.error : undefined
                    }
                    wrapperClassName="sm:w-80"
                    className="py-1 font-mono text-xs"
                  />
                )}
              </div>
            )}

            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
              {decryptedBundle.files.map((entry, idx) => {
                const previewInfo = classifyPreviewableFile(
                  entry.name,
                  entry.mimeType,
                  entry.size,
                );
                const canPreview = previewInfo.kind !== "unsupported";
                const resolvedName = resolvedDownloadNames[idx] ?? entry.name;
                const isRenamed =
                  autoRenameEnabled &&
                  Boolean(activeRenamePattern) &&
                  resolvedName !== entry.name;

                return (
                  <li
                    key={`${entry.name}-${entry.byteOffset}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs transition-colors hover:bg-canvas/70"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate font-mono text-fg">{entry.name}</p>
                      {isRenamed && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="accent" size="sm">
                            Saves as
                          </Badge>
                          <span className="truncate font-mono text-[11px] text-accent">
                            {resolvedName}
                          </span>
                        </div>
                      )}
                      <p className="text-[11px] tabular-nums text-muted">
                        {formatBytes(entry.size)}
                        {canPreview
                          ? ` · ${previewInfo.label} preview available`
                          : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {canPreview && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => onSelectPreview(entry)}
                        >
                          Safe preview
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => onDownloadEntry(entry, idx)}
                      >
                        Save file
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      <FilePreviewModal
        file={keysUnlocked ? previewEntry : null}
        decryptedChunks={
          keysUnlocked && decryptedBundle ? decryptedBundle.chunks : null
        }
        onClose={() => onSelectPreview(null)}
        onDownload={(entry) => onDownloadEntry(entry)}
      />
    </>
  );
}
