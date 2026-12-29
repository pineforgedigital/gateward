"use client";

import Link from "next/link";
import { PiiPreflightBanner } from "@/components/send/PiiPreflightBanner";
import { SendCompletedCard } from "@/components/send/SendCompletedCard";
import { SendContextSelectors } from "@/components/send/SendContextSelectors";
import { SendPayloadComposer } from "@/components/send/SendPayloadComposer";
import { SendSecurityPolicyCard } from "@/components/send/SendSecurityPolicyCard";
import { SendUndoBanner } from "@/components/send/SendUndoBanner";
import { TransferProgressPanel } from "@/components/shared/TransferProgressPanel";
import { useUnsavedChangesGuard } from "@/components/shared/useUnsavedChangesGuard";
import type { AcceptedContactTarget } from "@/components/send/types";
import { useSendFormState } from "@/components/send/useSendFormState";
import {
  AlertBanner,
  Button,
  buttonStyles,
  Card,
  SectionHeader,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";
import { formatBytes } from "@/lib/transfers/format";

export type { AcceptedContactTarget };

interface SendTransferFormProps {
  acceptedContacts?: AcceptedContactTarget[];
  initialMatters?: readonly MatterListItem[];
  initialTemplates?: readonly RequestTemplateItem[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialTemplateId?: string | null;
  initialMatterId?: string | null;
  planTier?: PlanTier;
}

export function SendTransferForm({
  acceptedContacts = [],
  initialMatters = [],
  initialTemplates = [],
  policiesSummary,
  initialTemplateId = null,
  initialMatterId = null,
  planTier = "free",
}: SendTransferFormProps) {
  const form = useSendFormState({
    acceptedContacts,
    initialMatters,
    initialTemplates,
    policiesSummary,
    initialTemplateId,
    initialMatterId,
    planTier,
  });

  const { submission } = form;
  const hasUnsavedDraft =
    !submission.completed &&
    !submission.pendingUndo &&
    !submission.isSubmitting &&
    (form.selectedFiles.length > 0 || form.secretText.trim().length > 0);
  useUnsavedChangesGuard(hasUnsavedDraft);

  if (submission.pendingUndo) {
    return (
      <SendUndoBanner
        pendingUndo={submission.pendingUndo}
        undoSecondsLeft={submission.undoSecondsLeft}
        isDispatchingEmail={submission.isDispatchingEmail}
        isCancelling={submission.isCancelling}
        emailError={submission.emailError}
        onCancelAndBurn={() => void submission.handleCancelAndBurnPending()}
        onDispatchNow={() =>
          void submission.dispatchPendingEmail(submission.pendingUndo!)
        }
      />
    );
  }

  if (submission.completed) {
    return (
      <SendCompletedCard
        completed={submission.completed}
        errorMessage={submission.errorMessage}
        onReset={form.handleReset}
      />
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Encrypted transfer"
        title="Send files or secrets privately"
        description="Everything is locked inside your browser before leaving your device."
        actions={
          <div
            role="tablist"
            aria-label="Payload type"
            className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-border bg-canvas p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={form.quickSecretMode}
              disabled={submission.isSubmitting}
              onClick={form.enterQuickSecretMode}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                form.quickSecretMode
                  ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                  : "text-muted hover:text-fg"
              }`}
            >
              Quick secret
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!form.quickSecretMode && form.mode === "secret"}
              disabled={submission.isSubmitting}
              onClick={() => form.exitQuickSecretMode("secret")}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                !form.quickSecretMode && form.mode === "secret"
                  ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                  : "text-muted hover:text-fg"
              }`}
            >
              Text message
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!form.quickSecretMode && form.mode === "file"}
              disabled={submission.isSubmitting}
              onClick={() => form.exitQuickSecretMode("file")}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                !form.quickSecretMode && form.mode === "file"
                  ? "bg-surface text-fg shadow-2xs ring-1 ring-border/80"
                  : "text-muted hover:text-fg"
              }`}
            >
              Upload files
            </button>
          </div>
        }
      />

      <Card padding="lg">
        <form onSubmit={(e) => void form.handleSubmit(e)} className="space-y-6">
          <SendPayloadComposer
            mode={form.mode}
            quickSecretMode={form.quickSecretMode}
            secretText={form.secretText}
            secretBytesLength={form.secretBytesLength}
            selectedFiles={form.selectedFiles}
            maxUploadBytes={form.maxUploadBytes}
            maxFilesPerBundle={form.limits.maxFilesPerBundle}
            isSubmitting={submission.isSubmitting}
            onSecretChange={(val) => {
              form.setSecretText(val);
              submission.setErrorMessage(null);
            }}
            onFilesChange={(nextFiles) => {
              form.setSelectedFiles(nextFiles);
              submission.setErrorMessage(null);
              submission.setUpgradeNotice(null);
            }}
            onValidationError={(msg) => submission.setErrorMessage(msg)}
          />

          {form.activePiiSummary &&
            form.activePiiSummary.hasFindings &&
            form.activePiiSignature &&
            form.dismissedPiiSig !== form.activePiiSignature && (
              <PiiPreflightBanner
                totalCount={form.activePiiSummary.totalCount}
                byCategory={form.activePiiSummary.byCategory}
                fileFindings={
                  form.mode === "file" && form.activeFilePiiSummary
                    ? form.activeFilePiiSummary.fileFindings
                    : []
                }
                canMaskText={form.mode === "secret"}
                needsSecurityHardening={
                  !form.pinEnabled || !form.selectedPreset.burnAfterView
                }
                onHardenSecurity={form.handleHardenPiiSecurity}
                onMaskText={form.handleMaskPiiText}
                onDismiss={() =>
                  form.setDismissedPiiSig(form.activePiiSignature)
                }
              />
            )}

          <div className="space-y-5 border-t border-border pt-6">
            <SendSecurityPolicyCard
              quickSecretMode={form.quickSecretMode}
              deliveryChannel={form.deliveryChannel}
              recipientEmail={form.recipientEmail}
              normalizedEmail={form.normalizedEmail}
              acceptedContacts={acceptedContacts}
              matchedContact={form.matchedContact}
              presetId={form.presetId}
              selectedTtlSeconds={form.selectedPreset.ttlSeconds}
              maxTtlSeconds={form.limits.maxTtlSeconds}
              maxPolicyTtlSeconds={form.activeSendPolicy?.maxTtlSeconds ?? null}
              planTier={planTier}
              maxDownloads={form.maxDownloads}
              availableAtLocal={form.availableAtLocal}
              pinEnabled={form.pinEnabled}
              pinInput={form.pinInput}
              requireAttestation={form.requireAttestation}
              requiredAttestationCount={form.requiredAttestationCount}
              watermarkPreview={form.watermarkPreview}
              requireFenceView={form.requireFenceView}
              policyEnforcesWatermark={form.policyEnforcesWatermark}
              policyEnforcesPin={form.policyEnforcesPin}
              policyForceBurn={form.policyForceBurn}
              policyRequireSplitKeyEmail={form.policyRequireSplitKeyEmail}
              showMoreOptions={form.showMoreOptions}
              reminderOffsetHours={form.reminderOffsetHours}
              reminderEmail={form.reminderEmail}
              activeScenarioPreset={form.activeScenarioPreset}
              privateLabel={form.privateLabel}
              privateTagsInput={form.privateTagsInput}
              privateNote={form.privateNote}
              selectedMatterId={form.selectedMatterId}
              isUnlocked={form.isUnlocked}
              canUnlockVault={
                form.canUnlockWithPassword || form.canUnlockWithPasskeyPrf
              }
              contextSelectors={
                <SendContextSelectors
                  initialTemplates={initialTemplates}
                  matterOptions={form.matterOptions}
                  hasMatters={initialMatters.length > 0}
                  policyClampedNotice={form.policyClampedNotice}
                  selectedTemplateId={form.selectedTemplateId}
                  selectedMatterId={form.selectedMatterId}
                  isSubmitting={submission.isSubmitting}
                  onSelectTemplate={form.applySendTemplate}
                  onSelectMatter={form.handleSelectMatter}
                />
              }
              isSubmitting={submission.isSubmitting}
              onDeliveryChannelChange={(channel) => {
                form.setDeliveryChannel(channel);
                submission.setErrorMessage(null);
              }}
              onRecipientEmailChange={(value) => {
                form.setRecipientEmail(value);
                submission.setErrorMessage(null);
              }}
              onSelectPreset={form.handleSelectExpirationPreset}
              onSelectScenarioPreset={form.handleSelectScenarioPreset}
              onMaxDownloadsChange={form.handleMaxDownloadsChange}
              onAvailableAtChange={form.setAvailableAtLocal}
              onPinEnabledChange={form.handlePinEnabledChange}
              onPinInputChange={form.setPinInput}
              onRequireAttestationChange={form.handleRequireAttestationChange}
              onRequiredAttestationCountChange={
                form.handleRequiredAttestationCountChange
              }
              onWatermarkPreviewChange={form.setWatermarkPreview}
              onRequireFenceViewChange={form.setRequireFenceView}
              onToggleMoreOptions={() =>
                form.setShowMoreOptions((prev) => !prev)
              }
              onReminderOffsetHoursChange={form.setReminderOffsetHours}
              onReminderEmailChange={form.setReminderEmail}
              onPrivateLabelChange={form.setPrivateLabel}
              onPrivateTagsChange={form.setPrivateTagsInput}
              onPrivateNoteChange={form.setPrivateNote}
              onOpenUnlockModal={form.openUnlockModal}
              onSwitchToFullOptions={() => form.exitQuickSecretMode("secret")}
            />
          </div>

          {submission.progress && (
            <TransferProgressPanel
              label={submission.progress.statusMessage}
              completedChunks={submission.progress.completedChunks}
              totalChunks={submission.progress.totalChunks}
              telemetry={submission.telemetry}
              canPause={submission.telemetry !== null}
              onPause={submission.handlePauseUpload}
              onResume={submission.handleResumeUpload}
              onCancel={submission.handleCancelUpload}
            />
          )}

          {submission.upgradeNotice ? (
            <AlertBanner
              variant="warning"
              action={
                <Link
                  href="/app/billing"
                  className={buttonStyles({ variant: "primary", size: "sm" })}
                >
                  Upgrade plan
                </Link>
              }
            >
              {submission.upgradeNotice}
            </AlertBanner>
          ) : (
            submission.errorMessage && (
              <AlertBanner
                variant="danger"
                action={
                  submission.canResumeUpload ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={submission.isSubmitting}
                      onClick={() =>
                        void submission.handleResumeFailedUpload(
                          form.clearComposerAfterSend,
                        )
                      }
                    >
                      Resume failed upload
                    </Button>
                  ) : undefined
                }
              >
                {submission.errorMessage}
              </AlertBanner>
            )
          )}

          <div className="rounded-xl border border-border bg-canvas px-4 py-3 text-xs text-fg-secondary">
            <p className="font-semibold text-fg">What your recipient will see</p>
            <p className="mt-1 leading-relaxed">
              {form.deliveryChannel === "email"
                ? form.matchedContact
                  ? "Delivered directly to your verified contact (no link password to share)."
                  : "Opens only after verifying a 6-digit email code (no account signup required)."
                : "Opens directly from the private link with no account signup required."}{" "}
              {form.selectedPreset.burnAfterView
                ? "Automatically deletes immediately after 1 open."
                : `Automatically deletes after ${form.selectedPreset.label.toLowerCase()}${
                    form.maxDownloads && form.maxDownloads > 1
                      ? ` or ${form.maxDownloads} opens`
                      : form.maxDownloads === 1
                        ? " or 1 open"
                        : ""
                  }.`}{" "}
              {(() => {
                const extras: string[] = [];
                if (form.pinEnabled) extras.push("passcode lock");
                if (form.watermarkPreview) extras.push("watermarked preview");
                if (form.requireFenceView) extras.push("Privacy Curtain");
                if (form.requireAttestation) {
                  extras.push(
                    `Sign-Off Receipt (${form.requiredAttestationCount} ${
                      form.requiredAttestationCount === 1 ? "signer" : "signers"
                    })`,
                  );
                }
                return extras.length > 0
                  ? `Extra protections active: ${extras.join(", ")}.`
                  : "";
              })()}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
            <span className="text-xs tabular-nums text-muted">
              {form.plannedChunks > 0
                ? `${formatBytes(form.activePayloadBytes)} · ${form.plannedChunks} ${
                    form.plannedChunks === 1 ? "encrypted part" : "encrypted parts"
                  }`
                : "Ready to encrypt in your browser"}
            </span>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={submission.isSubmitting}
              loadingLabel="Locking & uploading..."
              disabled={!form.canSubmit}
            >
              {form.deliveryChannel === "email"
                ? form.matchedContact
                  ? "Deliver to contact"
                  : "Send via email"
                : form.quickSecretMode
                  ? "Create secret link"
                  : "Create private link"}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
