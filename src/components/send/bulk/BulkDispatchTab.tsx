"use client";

import { BulkBatchHistoryPanel } from "@/components/send/bulk/BulkBatchHistoryPanel";
import { BulkDropboxConfigSection } from "@/components/send/bulk/BulkDropboxConfigSection";
import { BulkRecipientTable } from "@/components/send/bulk/BulkRecipientTable";
import { BulkTransferConfigSection } from "@/components/send/bulk/BulkTransferConfigSection";
import { useBulkDispatch } from "@/components/send/bulk/useBulkDispatch";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Input,
  LockIcon,
  ProgressBar,
  SectionHeader,
  Select,
} from "@/components/ui";
import { MAX_BULK_RECIPIENTS_HARD_CAP } from "@/lib/batches/csv";
import { DEFAULT_BULK_CONCURRENCY } from "@/lib/batches/runner";
import { TRANSFER_LABEL_MAX_CHARS } from "@/lib/crypto";
import type { DropboxSummaryItem } from "@/lib/dropboxes/validation";
import type { PlanTier } from "@/lib/entitlements/plans";
import { formatMatterOptionLabel } from "@/lib/matters/client";
import type {
  MatterOrgOption,
  UserOrgPoliciesSummary,
} from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";

interface BulkDispatchTabProps {
  planTier: PlanTier;
  initialMatters?: readonly MatterListItem[];
  transferTemplates?: readonly RequestTemplateItem[];
  dropboxTemplates?: readonly RequestTemplateItem[];
  initialDropboxes?: readonly DropboxSummaryItem[];
  orgOptions?: readonly MatterOrgOption[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialMatterId?: string | null;
}

export function BulkDispatchTab({
  planTier,
  initialMatters = [],
  transferTemplates = [],
  dropboxTemplates = [],
  initialDropboxes = [],
  orgOptions = [],
  policiesSummary,
  initialMatterId = null,
}: BulkDispatchTabProps) {
  const bulk = useBulkDispatch({
    planTier,
    initialMatters,
    transferTemplates,
    dropboxTemplates,
    initialDropboxes,
    policiesSummary,
    initialMatterId,
  });

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Bounded Zero-Knowledge Bulk Dispatch"
        title="Bulk Client Dispatch"
        description="Send an encrypted secret or file bundle to up to 50 clients with unique per-recipient keys, or request client document uploads across a CSV list."
        actions={
          <div
            role="tablist"
            aria-label="Bulk dispatch mode"
            className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-canvas p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={bulk.batchMode === "transfer"}
              disabled={bulk.isRunning}
              onClick={() => bulk.switchBatchMode("transfer")}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${bulk.batchMode === "transfer"
                ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                : "text-muted hover:text-fg"
                }`}
            >
              Send files or secrets
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bulk.batchMode === "dropbox_invite"}
              disabled={bulk.isRunning}
              onClick={() => bulk.switchBatchMode("dropbox_invite")}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${bulk.batchMode === "dropbox_invite"
                ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                : "text-muted hover:text-fg"
                }`}
            >
              Send File Request invites
            </button>
          </div>
        }
      />

      <Card padding="lg">
        <form onSubmit={bulk.handleStartBatch} className="space-y-6">
          {/* Scope, Matter, Template & Private Batch Label */}
          <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4">
            {bulk.policyClampedNotice && (
              <AlertBanner variant="neutral">{bulk.policyClampedNotice}</AlertBanner>
            )}

            {bulk.activePolicy?.allowedRecipientDomains &&
              bulk.activePolicy.allowedRecipientDomains.length > 0 && (
                <AlertBanner variant="neutral">
                  Organization domain guardrail active: recipients must match{" "}
                  <span className="font-medium">
                    {bulk.activePolicy.allowedRecipientDomains.join(", ")}
                  </span>
                  .
                </AlertBanner>
              )}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {orgOptions.length > 0 && (
                <Select
                  id="bulk-org-select"
                  label="Workspace scope"
                  disabled={bulk.isRunning}
                  value={bulk.selectedOrgId}
                  onChange={(e) => bulk.handleOrgScopeChange(e.target.value)}
                >
                  <option value="">Personal workspace</option>
                  {orgOptions.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </Select>
              )}

              {bulk.scopedMatters.length > 0 && (
                <Select
                  id="bulk-matter-select"
                  label="Client Folder (optional)"
                  disabled={bulk.isRunning}
                  value={bulk.selectedMatterId}
                  onChange={(e) => bulk.handleMatterChange(e.target.value)}
                >
                  <option value="">No folder attached</option>
                  {bulk.scopedMatters.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatMatterOptionLabel(m, bulk.effectiveDecryptedMatters)}
                    </option>
                  ))}
                </Select>
              )}

              {bulk.scopedTemplates.length > 0 && (
                <Select
                  id="bulk-template-select"
                  label="Apply template (optional)"
                  disabled={bulk.isRunning}
                  value={bulk.selectedTemplateId}
                  onChange={(e) => bulk.handleApplyTemplate(e.target.value)}
                >
                  <option value="">Custom settings</option>
                  {bulk.scopedTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </Select>
              )}

              <Input
                id="bulk-batch-label"
                label="Private batch label (encrypted)"
                labelAction={
                  !bulk.isUnlocked &&
                    (bulk.canUnlockWithPassword || bulk.canUnlockWithPasskeyPrf) ? (
                    <button
                      type="button"
                      onClick={bulk.openUnlockModal}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <LockIcon className="h-3 w-3" />
                      Unlock vault
                    </button>
                  ) : null
                }
                disabled={bulk.isRunning}
                value={bulk.batchLabel}
                maxLength={TRANSFER_LABEL_MAX_CHARS}
                placeholder="e.g. 2026 Q4 K-1 Packets"
                onChange={(e) => bulk.setBatchLabel(e.target.value)}
              />
            </div>
          </div>

          {bulk.batchMode === "transfer" ? (
            <BulkTransferConfigSection
              payloadMode={bulk.payloadMode}
              onPayloadModeChange={bulk.setPayloadMode}
              selectedFiles={bulk.selectedFiles}
              onFilesChange={bulk.setSelectedFiles}
              sharedSecretText={bulk.sharedSecretText}
              onSecretTextChange={bulk.setSharedSecretText}
              secretBytesLength={bulk.secretBytesLength}
              limits={bulk.limits}
              isRunning={bulk.isRunning}
              onValidationError={bulk.setRunError}
              activePiiSummary={bulk.activePiiSummary}
              activeFilePiiSummary={bulk.activeFilePiiSummary}
              activePiiSignature={bulk.activePiiSignature}
              dismissedPiiSig={bulk.dismissedPiiSig}
              activeEffectivePinRequired={bulk.activeEffectivePinRequired}
              selectedPreset={bulk.selectedPreset}
              activePolicy={bulk.activePolicy}
              onHardenSecurity={bulk.handleHardenSecurity}
              onMaskSecretPii={bulk.handleMaskSecretPii}
              onDismissPii={bulk.handleDismissPii}
              presetId={bulk.presetId}
              onPresetIdChange={bulk.setPresetId}
              activeMaxTtlSeconds={bulk.activeMaxTtlSeconds}
              maxDownloads={bulk.maxDownloads}
              onMaxDownloadsChange={bulk.setMaxDownloads}
              onPinEnabledChange={bulk.setPinEnabled}
              sharedPin={bulk.sharedPin}
              onSharedPinChange={bulk.setSharedPin}
              requireAttestation={bulk.requireAttestation}
              onRequireAttestationChange={bulk.setRequireAttestation}
              watermarkPreview={bulk.watermarkPreview}
              onWatermarkPreviewChange={bulk.setWatermarkPreview}
              reminderOffsetHours={bulk.reminderOffsetHours}
              onReminderOffsetHoursChange={bulk.setReminderOffsetHours}
              reminderUseRecipientEmail={bulk.reminderUseRecipientEmail}
              onReminderUseRecipientEmailChange={bulk.setReminderUseRecipientEmail}
              reminderFixedEmail={bulk.reminderFixedEmail}
              onReminderFixedEmailChange={bulk.setReminderFixedEmail}
            />
          ) : (
            <BulkDropboxConfigSection
              dropboxStrategy={bulk.dropboxStrategy}
              onStrategyChange={bulk.setDropboxStrategy}
              sharedDropboxId={bulk.sharedDropboxId}
              onSharedDropboxIdChange={bulk.setSharedDropboxId}
              scopedDropboxes={bulk.scopedDropboxes}
              dropboxTitle={bulk.dropboxTitle}
              onDropboxTitleChange={bulk.setDropboxTitle}
              dropboxMaxSizeMb={bulk.dropboxMaxSizeMb}
              onDropboxMaxSizeMbChange={bulk.setDropboxMaxSizeMb}
              dropboxMaxSubmissions={bulk.dropboxMaxSubmissions}
              onDropboxMaxSubmissionsChange={bulk.setDropboxMaxSubmissions}
              dropboxTtlDays={bulk.dropboxTtlDays}
              onDropboxTtlDaysChange={bulk.setDropboxTtlDays}
              selectedOrgId={bulk.selectedOrgId}
              dropboxQuorum={bulk.dropboxQuorum}
              onDropboxQuorumChange={bulk.setDropboxQuorum}
              customInviteNote={bulk.customInviteNote}
              onCustomInviteNoteChange={bulk.setCustomInviteNote}
              limits={bulk.limits}
              isRunning={bulk.isRunning}
            />
          )}

          {/* CSV / Editable Recipients Table */}
          <div className="border-t border-border pt-6">
            <BulkRecipientTable
              recipients={bulk.recipients}
              maxRecipients={bulk.limits.maxBatchRecipients}
              planTier={planTier}
              pinRequired={
                bulk.batchMode === "transfer" && bulk.activeEffectivePinRequired
              }
              sharedPin={bulk.sharedPin}
              allowedDomains={bulk.activePolicy?.allowedRecipientDomains}
              rowProgressByEmail={bulk.rowProgressByEmail}
              isRunning={bulk.isRunning}
              onRecipientsChange={bulk.setRecipients}
              onClearProgress={bulk.clearProgress}
            />
          </div>

          {bulk.isRunning && bulk.recipients.length > 0 && (
            <div className="space-y-2 rounded-xl border border-border bg-surface-subtle p-4">
              <div className="flex items-center justify-between text-xs font-medium text-fg">
                <span>
                  Running up to {DEFAULT_BULK_CONCURRENCY} client encryption workers...
                </span>
                <span>
                  {bulk.completedCount} / {bulk.recipients.length} processed
                </span>
              </div>
              <ProgressBar
                label="Dispatch progress"
                value={bulk.completedCount}
                max={bulk.recipients.length}
                variant="accent"
              />
            </div>
          )}

          {bulk.runError && (
            <AlertBanner variant="danger">{bulk.runError}</AlertBanner>
          )}
          {bulk.runSummary && (
            <AlertBanner
              variant={bulk.failedRowsCount > 0 ? "warning" : "success"}
              action={
                bulk.failedRowsCount > 0 &&
                bulk.activeBatchId &&
                !bulk.isRunning ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void bulk.handleRetryFailed()}
                  >
                    Retry failed ({bulk.failedRowsCount})
                  </Button>
                ) : undefined
              }
            >
              {bulk.runSummary}
            </AlertBanner>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <div className="flex items-center gap-2 text-xs text-muted">
              <Badge size="sm" variant="neutral">
                Max{" "}
                {Math.min(
                  bulk.limits.maxBatchRecipients,
                  MAX_BULK_RECIPIENTS_HARD_CAP,
                )}{" "}
                / batch
              </Badge>
              <span>
                Every recipient gets an independent browser-encrypted key &amp; cleared memory after send.
              </span>
            </div>

            <div className="flex items-center gap-2">
              {bulk.isRunning && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={bulk.abortRemaining}
                >
                  Stop remaining
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={bulk.isRunning}
                disabled={bulk.recipients.length === 0}
              >
                {bulk.batchMode === "transfer"
                  ? `Create & send (${bulk.recipients.length})`
                  : `Send File Request invites (${bulk.recipients.length})`}
              </Button>
            </div>
          </div>
        </form>
      </Card>

      <BulkBatchHistoryPanel
        batches={bulk.batches}
        isLoading={bulk.batchesLoading}
        onRefresh={() => void bulk.fetchBatches()}
        onBatchesChange={bulk.setBatches}
      />
    </div>
  );
}
