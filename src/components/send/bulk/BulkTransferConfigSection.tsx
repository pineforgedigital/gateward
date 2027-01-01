"use client";

import { PiiPreflightBanner } from "@/components/send/PiiPreflightBanner";
import {
  EXPIRATION_PRESETS,
  type ExpirationPreset,
  type ExpirationPresetId,
  type PayloadMode,
} from "@/components/send/types";
import { MultiFileDropzone } from "@/components/shared/MultiFileDropzone";
import { Input, Select, Switch, Textarea } from "@/components/ui";
import type { PlanLimits } from "@/lib/entitlements/plans";
import type { EffectiveOrgPolicy } from "@/lib/orgs/policies";
import type { PiiFilesScanSummary, PiiScanSummary } from "@/lib/privacy/pii-scanner";
import { formatBytes } from "@/lib/transfers/format";

interface BulkTransferConfigSectionProps {
  payloadMode: PayloadMode;
  onPayloadModeChange: (mode: PayloadMode) => void;
  selectedFiles: File[];
  onFilesChange: (files: File[]) => void;
  sharedSecretText: string;
  onSecretTextChange: (value: string) => void;
  secretBytesLength: number;
  limits: PlanLimits;
  isRunning: boolean;
  onValidationError: (message: string | null) => void;
  activePiiSummary: PiiScanSummary | PiiFilesScanSummary | null;
  activeFilePiiSummary: PiiFilesScanSummary | null;
  activePiiSignature: string | null;
  dismissedPiiSig: string | null;
  activeEffectivePinRequired: boolean;
  selectedPreset: ExpirationPreset;
  activePolicy: EffectiveOrgPolicy | null;
  onHardenSecurity: () => void;
  onMaskSecretPii: () => void;
  onDismissPii: (signature: string) => void;
  presetId: ExpirationPresetId;
  onPresetIdChange: (id: ExpirationPresetId) => void;
  activeMaxTtlSeconds: number;
  maxDownloads: number | null;
  onMaxDownloadsChange: (value: number | null) => void;
  onPinEnabledChange: (enabled: boolean) => void;
  sharedPin: string;
  onSharedPinChange: (value: string) => void;
  requireAttestation: boolean;
  onRequireAttestationChange: (enabled: boolean) => void;
  watermarkPreview: boolean;
  onWatermarkPreviewChange: (enabled: boolean) => void;
  reminderOffsetHours: "" | "6" | "24";
  onReminderOffsetHoursChange: (value: "" | "6" | "24") => void;
  reminderUseRecipientEmail: boolean;
  onReminderUseRecipientEmailChange: (enabled: boolean) => void;
  reminderFixedEmail: string;
  onReminderFixedEmailChange: (value: string) => void;
}

export function BulkTransferConfigSection({
  payloadMode,
  onPayloadModeChange,
  selectedFiles,
  onFilesChange,
  sharedSecretText,
  onSecretTextChange,
  secretBytesLength,
  limits,
  isRunning,
  onValidationError,
  activePiiSummary,
  activeFilePiiSummary,
  activePiiSignature,
  dismissedPiiSig,
  activeEffectivePinRequired,
  selectedPreset,
  activePolicy,
  onHardenSecurity,
  onMaskSecretPii,
  onDismissPii,
  presetId,
  onPresetIdChange,
  activeMaxTtlSeconds,
  maxDownloads,
  onMaxDownloadsChange,
  onPinEnabledChange,
  sharedPin,
  onSharedPinChange,
  requireAttestation,
  onRequireAttestationChange,
  watermarkPreview,
  onWatermarkPreviewChange,
  reminderOffsetHours,
  onReminderOffsetHoursChange,
  reminderUseRecipientEmail,
  onReminderUseRecipientEmailChange,
  reminderFixedEmail,
  onReminderFixedEmailChange,
}: BulkTransferConfigSectionProps) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-fg">
            Shared encrypted payload
          </h3>
          <p className="text-xs text-muted">
            Each recipient receives an independently encrypted copy with separate email verification and browser encryption keys.
          </p>
        </div>

        <div className="inline-flex rounded-md border border-border bg-surface-subtle p-1">
          <button
            type="button"
            disabled={isRunning}
            onClick={() => onPayloadModeChange("file")}
            className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${payloadMode === "file"
              ? "bg-surface text-fg shadow-xs"
              : "text-muted hover:text-fg"
              }`}
          >
            File bundle
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => onPayloadModeChange("secret")}
            className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${payloadMode === "secret"
              ? "bg-surface text-fg shadow-xs"
              : "text-muted hover:text-fg"
              }`}
          >
            Text secret
          </button>
        </div>
      </div>

      {payloadMode === "file" ? (
        <MultiFileDropzone
          inputId="bulk-file-input"
          files={selectedFiles}
          maxTotalBytes={limits.maxTransferSizeBytes}
          maxFiles={limits.maxFilesPerBundle}
          disabled={isRunning}
          onChange={onFilesChange}
          onValidationError={onValidationError}
          caption={`Up to ${limits.maxFilesPerBundle} files · Max ${formatBytes(limits.maxTransferSizeBytes)} per transfer`}
        />
      ) : (
        <Textarea
          id="bulk-secret-textarea"
          label="Shared secret or message"
          labelAction={
            <span className="font-mono text-xs text-muted">
              {formatBytes(secretBytesLength)}
            </span>
          }
          disabled={isRunning}
          rows={5}
          value={sharedSecretText}
          placeholder="Enter secret instructions, access token, or encrypted notice..."
          onChange={(e) => onSecretTextChange(e.target.value)}
        />
      )}

      {activePiiSummary &&
        activePiiSummary.hasFindings &&
        activePiiSignature &&
        dismissedPiiSig !== activePiiSignature && (
          <PiiPreflightBanner
            totalCount={activePiiSummary.totalCount}
            byCategory={activePiiSummary.byCategory}
            fileFindings={
              payloadMode === "file" && activeFilePiiSummary
                ? activeFilePiiSummary.fileFindings
                : []
            }
            canMaskText={payloadMode === "secret"}
            needsSecurityHardening={
              !activeEffectivePinRequired ||
              (!selectedPreset.burnAfterView &&
                !activePolicy?.forceBurnAfterView)
            }
            onHardenSecurity={onHardenSecurity}
            onMaskText={onMaskSecretPii}
            onDismiss={() => onDismissPii(activePiiSignature)}
          />
        )}

      {/* Transfer Security Controls */}
      <div className="grid gap-4 rounded-xl border border-border bg-surface-subtle p-4 sm:grid-cols-2 lg:grid-cols-3">
        <Select
          id="bulk-expiration-preset"
          label="Expiration policy"
          disabled={
            isRunning || Boolean(activePolicy?.forceBurnAfterView)
          }
          value={presetId}
          onChange={(e) =>
            onPresetIdChange(e.target.value as ExpirationPresetId)
          }
          hint={
            activePolicy?.forceBurnAfterView
              ? "Enforced by organization policy"
              : undefined
          }
        >
          {EXPIRATION_PRESETS.filter(
            (p) => p.burnAfterView || p.ttlSeconds <= activeMaxTtlSeconds,
          ).map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}: {preset.description}
            </option>
          ))}
        </Select>

        <Input
          id="bulk-max-downloads"
          label="Max downloads per recipient"
          type="number"
          min={1}
          max={100}
          disabled={
            isRunning ||
            selectedPreset.burnAfterView ||
            Boolean(activePolicy?.forceBurnAfterView)
          }
          value={
            selectedPreset.burnAfterView ||
              activePolicy?.forceBurnAfterView
              ? "1"
              : maxDownloads === null
                ? ""
                : String(maxDownloads)
          }
          placeholder="Unlimited until expiry"
          onChange={(e) => {
            const val = e.target.value.trim();
            onMaxDownloadsChange(
              val === "" ? null : Math.max(1, Math.min(100, Number(val))),
            );
          }}
        />

        <div className="space-y-2">
          <Switch
            id="bulk-pin-switch"
            label="Require 2FA PIN"
            description={
              activePolicy?.requirePin
                ? "Mandatory under organization policy"
                : "Use per-row CSV PIN or fallback PIN below"
            }
            checked={activeEffectivePinRequired}
            disabled={isRunning || Boolean(activePolicy?.requirePin)}
            onCheckedChange={onPinEnabledChange}
          />
          {activeEffectivePinRequired && (
            <Input
              id="bulk-shared-pin"
              label="Fallback shared PIN (optional if CSV provides PINs)"
              type="text"
              monospace
              disabled={isRunning}
              value={sharedPin}
              placeholder="6+ characters"
              onChange={(e) => onSharedPinChange(e.target.value)}
            />
          )}
        </div>

        <Switch
          id="bulk-attestation-switch"
          label="Require Sign-Off Receipt"
          description="Recipients sign a delivery confirmation receipt in their browser after opening."
          checked={requireAttestation}
          disabled={isRunning}
          onCheckedChange={onRequireAttestationChange}
        />
        <Switch
          id="bulk-watermark-preview-switch"
          label="Watermark browser previews"
          description={
            activePolicy?.enforceWatermarkPreview
              ? "Enforced by your active organization security policy."
              : "Stamp revealed text, PDF, and image previews in browser memory with a timestamped deterrent."
          }
          checked={Boolean(
            activePolicy?.enforceWatermarkPreview || watermarkPreview,
          )}
          disabled={
            isRunning || Boolean(activePolicy?.enforceWatermarkPreview)
          }
          onCheckedChange={onWatermarkPreviewChange}
        />

        <Select
          id="bulk-reminder-select"
          label="Unviewed expiry reminder"
          disabled={isRunning}
          value={reminderOffsetHours}
          onChange={(e) =>
            onReminderOffsetHoursChange(e.target.value as "" | "6" | "24")
          }
        >
          <option value="">No reminder</option>
          <option value="6">6 hours before expiry</option>
          <option value="24">24 hours before expiry</option>
        </Select>

        {reminderOffsetHours !== "" && (
          <div className="space-y-2">
            <Switch
              id="bulk-reminder-recipient-switch"
              label="Remind each recipient directly"
              checked={reminderUseRecipientEmail}
              disabled={isRunning}
              onCheckedChange={onReminderUseRecipientEmailChange}
            />
            {!reminderUseRecipientEmail && (
              <Input
                id="bulk-reminder-fixed-email"
                label="Reminder notification email"
                type="email"
                disabled={isRunning}
                value={reminderFixedEmail}
                placeholder="team@firm.com"
                onChange={(e) => onReminderFixedEmailChange(e.target.value)}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
