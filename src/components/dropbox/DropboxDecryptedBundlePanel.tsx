"use client";

import { FilePreviewModal } from "@/components/shared/FilePreviewModal";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import type { BundleFileEntry } from "@/lib/crypto";
import type { DecryptedDropboxBundle } from "@/components/dropbox/types";
import { classifyPreviewableFile } from "@/lib/preview/policy";
import { formatBytes } from "@/lib/transfers/format";

interface DropboxDecryptedBundlePanelProps {
  keysUnlocked: boolean;
  decryptedBundle: DecryptedDropboxBundle | null;
  previewEntry: BundleFileEntry | null;
  onSelectPreview: (entry: BundleFileEntry | null) => void;
  onDownloadEntry: (entry: BundleFileEntry) => void;
  onDownloadAll: () => void;
  onWipeRam: () => void;
}

export function DropboxDecryptedBundlePanel({
  keysUnlocked,
  decryptedBundle,
  previewEntry,
  onSelectPreview,
  onDownloadEntry,
  onDownloadAll,
  onWipeRam,
}: DropboxDecryptedBundlePanelProps) {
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

            <ul className="divide-y divide-border rounded-md border border-border bg-canvas">
              {decryptedBundle.files.map((entry, idx) => {
                const previewInfo = classifyPreviewableFile(
                  entry.name,
                  entry.mimeType,
                  entry.size,
                );
                const canPreview = previewInfo.kind !== "unsupported";

                return (
                  <li
                    key={`${entry.name}-${entry.byteOffset}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-fg">{entry.name}</p>
                      <p className="text-[11px] text-muted">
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
                        onClick={() => onDownloadEntry(entry)}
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
        onDownload={onDownloadEntry}
      />
    </>
  );
}
