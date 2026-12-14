"use client";

import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { Input, Textarea } from "@/components/ui";
import type { PayloadMode } from "@/components/send/types";
import { formatBytes } from "@/lib/transfers/format";

interface SendPayloadComposerProps {
  mode: PayloadMode;
  quickSecretMode?: boolean;
  secretText: string;
  secretBytesLength: number;
  selectedFiles: File[];
  maxUploadBytes: number;
  maxFilesPerBundle: number;
  isSubmitting: boolean;
  onSecretChange: (value: string) => void;
  onFilesChange: (files: File[]) => void;
  onValidationError: (message: string | null) => void;
}

export function SendPayloadComposer({
  mode,
  quickSecretMode = false,
  secretText,
  secretBytesLength,
  selectedFiles,
  maxUploadBytes,
  maxFilesPerBundle,
  isSubmitting,
  onSecretChange,
  onFilesChange,
  onValidationError,
}: SendPayloadComposerProps) {
  return (
    <div className="space-y-4">
      {mode === "secret" && quickSecretMode ? (
        <Input
          id="quick-secret-input"
          type="password"
          showPasswordToggle
          monospace
          autoComplete="new-password"
          label="Password or secret"
          labelAction={
            <span className="font-mono text-xs text-muted">
              {formatBytes(secretBytesLength)}
            </span>
          }
          hint="Masked while typing. Locked in your browser before leaving your device."
          disabled={isSubmitting}
          value={secretText}
          onChange={(e) => onSecretChange(e.target.value)}
          placeholder="Paste password, API key, or one-time secret..."
        />
      ) : mode === "secret" ? (
        <Textarea
          id="secret-textarea"
          label="Content"
          labelAction={
            <span className="font-mono text-xs text-muted">
              {formatBytes(secretBytesLength)}
            </span>
          }
          monospace
          rows={7}
          disabled={isSubmitting}
          value={secretText}
          onChange={(e) => onSecretChange(e.target.value)}
          placeholder="Paste passwords, API keys, or sensitive notes..."
        />
      ) : (
        <div className="space-y-2">
          <span className="block text-xs font-medium text-fg-secondary">
            Content (files locked inside your browser before upload)
          </span>
          <MultiFileDropzone
            inputId="transfer-file-input"
            files={selectedFiles}
            maxTotalBytes={maxUploadBytes}
            maxFiles={maxFilesPerBundle}
            disabled={isSubmitting}
            onChange={onFilesChange}
            onValidationError={onValidationError}
          />
          {selectedFiles.some((file) =>
            /^image\/(png|jpeg|webp)$/i.test(file.type),
          ) && (
            <p className="text-xs text-fg-secondary">
              Tip: Click <span className="font-medium text-fg">Redact</span> on
              any attached photo above to black out sensitive numbers or strip
              camera metadata before upload.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
