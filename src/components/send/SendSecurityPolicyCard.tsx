"use client";

import Link from "next/link";
import { type ReactNode } from "react";
import { useExpirationPreview } from "@/components/shared/useExpirationPreview";
import { SendPresetsBar, type SendPresetKey } from "@/components/send/SendPresetsBar";
import {
  type AcceptedContactTarget,
  type DeliveryChannel,
  EXPIRATION_PRESETS,
  type ExpirationPresetId,
} from "@/components/send/types";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  HelpTip,
  Input,
  LockIcon,
  Select,
  Switch,
} from "@/components/ui";
import {
  TRANSFER_LABEL_MAX_CHARS,
  TRANSFER_MAX_TAGS,
  TRANSFER_NOTE_MAX_CHARS,
} from "@/lib/crypto";
import type { PlanTier } from "@/lib/entitlements/plans";
import { getQuickSecretExpirationPresets } from "@/lib/transfers/quick-secret";

interface SendSecurityPolicyCardProps {
  quickSecretMode?: boolean;
  deliveryChannel: DeliveryChannel;
  recipientEmail: string;
  normalizedEmail: string;
  acceptedContacts: AcceptedContactTarget[];
  matchedContact: AcceptedContactTarget | null;
  presetId: ExpirationPresetId;
  selectedTtlSeconds: number;
  maxTtlSeconds: number;
  maxPolicyTtlSeconds?: number | null;
  planTier: PlanTier;
  maxDownloads: number | null;
  availableAtLocal: string;
  pinEnabled: boolean;
  pinInput: string;
  requireAttestation: boolean;
  requiredAttestationCount?: number;
  watermarkPreview?: boolean;
  requireFenceView?: boolean;
  policyEnforcesWatermark?: boolean;
  policyEnforcesPin?: boolean;
  policyForceBurn?: boolean;
  policyRequireSplitKeyEmail?: boolean;
  showMoreOptions: boolean;
  reminderOffsetHours: "" | "6" | "24";
  reminderEmail: string;
  activeScenarioPreset: SendPresetKey | null;
  privateLabel: string;
  privateTagsInput: string;
  privateNote: string;
  selectedMatterId: string;
  isUnlocked: boolean;
  canUnlockVault: boolean;
  contextSelectors?: ReactNode;
  isSubmitting: boolean;
  onDeliveryChannelChange: (channel: DeliveryChannel) => void;
  onRecipientEmailChange: (value: string) => void;
  onSelectPreset: (id: ExpirationPresetId) => void;
  onSelectScenarioPreset: (key: SendPresetKey) => void;
  onMaxDownloadsChange: (value: number | null) => void;
  onAvailableAtChange: (value: string) => void;
  onPinEnabledChange: (enabled: boolean) => void;
  onPinInputChange: (value: string) => void;
  onRequireAttestationChange: (enabled: boolean) => void;
  onRequiredAttestationCountChange?: (count: number) => void;
  onWatermarkPreviewChange?: (enabled: boolean) => void;
  onRequireFenceViewChange?: (enabled: boolean) => void;
  onToggleMoreOptions: () => void;
  onReminderOffsetHoursChange: (value: "" | "6" | "24") => void;
  onReminderEmailChange: (value: string) => void;
  onPrivateLabelChange: (value: string) => void;
  onPrivateTagsChange: (value: string) => void;
  onPrivateNoteChange: (value: string) => void;
  onOpenUnlockModal: () => void;
  onSwitchToFullOptions?: () => void;
}

export function SendSecurityPolicyCard({
  quickSecretMode = false,
  deliveryChannel,
  recipientEmail,
  normalizedEmail,
  acceptedContacts,
  matchedContact,
  presetId,
  selectedTtlSeconds,
  maxTtlSeconds,
  maxPolicyTtlSeconds = null,
  planTier,
  maxDownloads,
  availableAtLocal,
  pinEnabled,
  pinInput,
  requireAttestation,
  requiredAttestationCount = 1,
  watermarkPreview = false,
  requireFenceView = false,
  policyEnforcesWatermark = false,
  policyEnforcesPin = false,
  policyForceBurn = false,
  policyRequireSplitKeyEmail = false,
  showMoreOptions,
  reminderOffsetHours,
  reminderEmail,
  activeScenarioPreset,
  privateLabel,
  privateTagsInput,
  privateNote,
  selectedMatterId,
  isUnlocked,
  canUnlockVault,
  contextSelectors,
  isSubmitting,
  onDeliveryChannelChange,
  onRecipientEmailChange,
  onSelectPreset,
  onSelectScenarioPreset,
  onMaxDownloadsChange,
  onAvailableAtChange,
  onPinEnabledChange,
  onPinInputChange,
  onRequireAttestationChange,
  onRequiredAttestationCountChange,
  onWatermarkPreviewChange,
  onRequireFenceViewChange,
  onToggleMoreOptions,
  onReminderOffsetHoursChange,
  onReminderEmailChange,
  onPrivateLabelChange,
  onPrivateTagsChange,
  onPrivateNoteChange,
  onOpenUnlockModal,
  onSwitchToFullOptions,
}: SendSecurityPolicyCardProps) {
  const visiblePresets = quickSecretMode
    ? getQuickSecretExpirationPresets(EXPIRATION_PRESETS)
    : EXPIRATION_PRESETS;
  const effectiveBurnSelected =
    EXPIRATION_PRESETS.find((p) => p.id === presetId)?.burnAfterView ?? false;
  const effectivePinRequired = policyEnforcesPin || pinEnabled;
  const effectiveWatermark = policyEnforcesWatermark || watermarkPreview;
  const effectiveMaxAllowedTtl = maxPolicyTtlSeconds
    ? Math.min(maxTtlSeconds, maxPolicyTtlSeconds)
    : maxTtlSeconds;
  const expirationPreview = useExpirationPreview(
    selectedTtlSeconds,
    effectiveBurnSelected,
  );

  const activeChips: string[] = [];
  if (selectedMatterId) {
    activeChips.push("Client Folder");
  }
  if (privateLabel.trim() || privateNote.trim() || privateTagsInput.trim()) {
    activeChips.push("Custom label");
  }
  if (matchedContact === null) {
    if (effectivePinRequired) {
      activeChips.push("PIN protection");
    }
    if (maxDownloads !== null && !effectiveBurnSelected) {
      activeChips.push(`Max opens: ${maxDownloads}`);
    }
    if (availableAtLocal.trim().length > 0) {
      activeChips.push("Scheduled release");
    }
    if (requireAttestation) {
      activeChips.push(
        requiredAttestationCount > 1
          ? `Sign-Off Receipt (${requiredAttestationCount} signers)`
          : "Sign-Off Receipt",
      );
    }
    if (effectiveWatermark) {
      activeChips.push("Watermark preview");
    }
    if (requireFenceView) {
      activeChips.push("Privacy Curtain");
    }
    if (reminderOffsetHours !== "") {
      activeChips.push(`Automatic Reminder (${reminderOffsetHours}h)`);
    }
  }

  const hasOrgPolicyLocks =
    policyEnforcesPin ||
    policyEnforcesWatermark ||
    policyForceBurn ||
    policyRequireSplitKeyEmail ||
    maxPolicyTtlSeconds !== null;

  const selectedPresetLabel =
    EXPIRATION_PRESETS.find((p) => p.id === presetId)?.label ?? "24 hours";

  return (
    <div className="space-y-5">
      {/* Live Protection Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium text-muted">
            Active protection:
          </span>
          <Badge variant={effectiveBurnSelected ? "warning" : "neutral"} size="sm">
            {effectiveBurnSelected
              ? "Delete after viewing"
              : `Expires in ${selectedPresetLabel}`}
          </Badge>
          {!effectiveBurnSelected && maxDownloads !== null && (
            <Badge variant="neutral" size="sm">
              <span className="tabular-nums">Max {maxDownloads} opens</span>
            </Badge>
          )}
          <Badge
            variant={
              deliveryChannel === "email" || policyRequireSplitKeyEmail
                ? "accent"
                : "neutral"
            }
            size="sm"
          >
            {deliveryChannel === "email" || policyRequireSplitKeyEmail
              ? matchedContact
                ? "Direct contact"
                : "Email OTP"
              : "Private link"}
          </Badge>
          {effectivePinRequired && (
            <Badge variant="accent" size="sm">
              PIN lock
            </Badge>
          )}
          {effectiveWatermark && (
            <Badge variant="neutral" size="sm">
              Watermark
            </Badge>
          )}
          {requireFenceView && (
            <Badge variant="neutral" size="sm">
              Privacy Curtain
            </Badge>
          )}
        </div>
        {hasOrgPolicyLocks && (
          <Badge variant="warning" size="sm">
            <LockIcon className="h-3 w-3" />
            <span>Org policy active</span>
          </Badge>
        )}
      </div>

      <fieldset disabled={isSubmitting}>
        <div className="flex items-center gap-1.5">
          <legend className="text-xs font-medium text-fg-secondary">
            Expires in
          </legend>
          <HelpTip
            label="About expiration and Delete after viewing"
            text="Links delete themselves automatically when the timer runs out, or immediately after the first view if you pick Delete after viewing."
          />
        </div>

        <div
          className={`mt-2 grid gap-2.5 sm:grid-cols-3 ${
            quickSecretMode ? "lg:grid-cols-5" : "lg:grid-cols-6"
          }`}
        >
          {visiblePresets.map((preset) => {
            const active = preset.id === presetId;
            const multiSignerBlocksBurn =
              preset.burnAfterView &&
              requireAttestation &&
              requiredAttestationCount > 1;
            const policyBlocksNonBurn = policyForceBurn && !preset.burnAfterView;
            const requiresUpgrade =
              !preset.burnAfterView && preset.ttlSeconds > maxTtlSeconds;
            const blockedByPolicy =
              !preset.burnAfterView &&
              maxPolicyTtlSeconds !== null &&
              preset.ttlSeconds > maxPolicyTtlSeconds;
            const isDisabled =
              requiresUpgrade ||
              blockedByPolicy ||
              multiSignerBlocksBurn ||
              policyBlocksNonBurn;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isDisabled}
                title={
                  multiSignerBlocksBurn
                    ? "Disabled for multi-signer receipts so every signer can view and sign."
                    : policyBlocksNonBurn || blockedByPolicy
                      ? "Restricted by your organization security policy."
                      : undefined
                }
                onClick={() => onSelectPreset(preset.id)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isDisabled
                    ? "cursor-not-allowed border-border/60 bg-surface-subtle/50 text-muted opacity-60"
                    : active
                      ? preset.burnAfterView
                        ? "cursor-pointer border-warning bg-warning-soft/75 text-warning-fg shadow-2xs ring-1 ring-warning/25"
                        : "cursor-pointer border-accent bg-accent-soft/60 text-accent shadow-2xs ring-1 ring-accent/25"
                      : "cursor-pointer border-border bg-surface text-fg-secondary hover:border-border-strong hover:bg-canvas/70 hover:text-fg"
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                  <span>{preset.label}</span>
                  {requiresUpgrade && (
                    <Badge variant="warning" size="sm">
                      Pro
                    </Badge>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] leading-tight text-muted">
                  {preset.description}
                </div>
              </button>
            );
          })}
        </div>

        {expirationPreview && (
          <p className="mt-2 text-xs text-muted">{expirationPreview}</p>
        )}

        {!quickSecretMode &&
          planTier === "free" &&
          effectiveMaxAllowedTtl <= 604_800 && (
          <p className="mt-2 text-xs text-muted">
            Free plan allows up to 7 days.{" "}
            <Link
              href="/app/billing"
              className="text-accent underline-offset-2 hover:underline"
            >
              Upgrade to Pro for 30-day links
            </Link>
            .
          </p>
        )}
      </fieldset>

      {quickSecretMode ? (
        <div className="space-y-4 rounded-lg border border-border bg-canvas p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-fg-secondary">
              Streamlined secret options (24h default, burn-after-view to 7d)
            </span>
            {onSwitchToFullOptions && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onSwitchToFullOptions}
                className="cursor-pointer text-xs font-medium text-accent underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-60"
              >
                All security options
              </button>
            )}
          </div>

          {policyRequireSplitKeyEmail && (
            <Input
              id="quick-secret-recipient-email"
              type="email"
              label="Recipient email address (required by organization policy)"
              required
              disabled={isSubmitting}
              value={recipientEmail}
              onChange={(e) => onRecipientEmailChange(e.target.value)}
              placeholder="client@company.com"
            />
          )}

          {matchedContact === null && (
            <div className="space-y-3">
              <Switch
                id="quick-secret-pin-switch"
                checked={effectivePinRequired}
                disabled={isSubmitting || policyEnforcesPin}
                onCheckedChange={onPinEnabledChange}
                label="Require a passcode"
                description={
                  policyEnforcesPin
                    ? "Required by your organization security policy."
                    : "Optional extra passcode shared over a separate channel."
                }
              />

              {effectivePinRequired && (
                <Input
                  id="quick-secret-pin-input"
                  type="password"
                  label="Passcode (minimum 6 characters)"
                  autoComplete="off"
                  minLength={6}
                  monospace
                  disabled={isSubmitting}
                  value={pinInput}
                  onChange={(e) => onPinInputChange(e.target.value)}
                  placeholder="Enter 6+ character passcode"
                  error={
                    pinInput.length > 0 && pinInput.trim().length < 6
                      ? "Passcode must be at least 6 characters."
                      : undefined
                  }
                />
              )}
            </div>
          )}
        </div>
      ) : (
      <div className="space-y-4">
        <fieldset disabled={isSubmitting}>
          <legend className="text-xs font-medium text-fg-secondary">
            Delivery method
          </legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={policyRequireSplitKeyEmail}
              title={
                policyRequireSplitKeyEmail
                  ? "Email delivery is required by your organization policy."
                  : undefined
              }
              onClick={() => onDeliveryChannelChange("magic_link")}
              className={`rounded-xl border px-4 py-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                policyRequireSplitKeyEmail
                  ? "cursor-not-allowed border-border/60 bg-surface/50 text-muted opacity-60"
                  : deliveryChannel === "magic_link"
                    ? "cursor-pointer border-accent bg-accent-soft/60 text-fg shadow-2xs ring-1 ring-accent/25"
                    : "cursor-pointer border-border bg-surface text-fg-secondary hover:border-border-strong hover:bg-canvas/70 hover:text-fg"
              }`}
            >
              <div className="text-xs font-semibold text-accent">
                Private link
              </div>
              <div className="mt-0.5 text-[11px] text-muted">
                Creates a link you can copy and paste anywhere.
              </div>
            </button>

            <button
              type="button"
              onClick={() => onDeliveryChannelChange("email")}
              className={`cursor-pointer rounded-xl border px-4 py-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                deliveryChannel === "email"
                  ? "border-accent bg-accent-soft/60 text-fg shadow-2xs ring-1 ring-accent/25"
                  : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:bg-canvas/70 hover:text-fg"
              }`}
            >
              <div className="text-xs font-semibold text-accent">
                Send via email
              </div>
              <div className="mt-0.5 text-[11px] text-muted">
                Verifies the recipient with a 6-digit email code (or drops
                directly to a contact).
              </div>
            </button>
          </div>

          {deliveryChannel === "email" && (
            <Card variant="subtle" padding="sm" className="mt-3 space-y-3 bg-surface">
              <Input
                id="recipient-email-input"
                type="email"
                label="Recipient email address"
                required
                value={recipientEmail}
                onChange={(e) => onRecipientEmailChange(e.target.value)}
                placeholder="client@company.com"
              />

              {acceptedContacts.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-muted">
                    Verified contacts:
                  </span>
                  {acceptedContacts.slice(0, 5).map((contact) => (
                    <button
                      key={contact.contactUserId}
                      type="button"
                      onClick={() => onRecipientEmailChange(contact.email)}
                      className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] transition-colors ${
                        matchedContact?.contactUserId === contact.contactUserId
                          ? "border-accent/50 bg-accent/10 font-medium text-accent"
                          : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
                      }`}
                    >
                      {contact.email}
                    </button>
                  ))}
                </div>
              )}

              {matchedContact ? (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="accent" size="sm">
                    Verified contact
                  </Badge>
                  <span className="text-muted">
                    Delivered directly to their encrypted inbox.
                  </span>
                </div>
              ) : (
                normalizedEmail.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant="accent" size="sm">
                      Email verification required
                    </Badge>
                    <span className="text-muted">
                      Recipient will confirm a 6-digit email code before
                      unlocking.
                    </span>
                  </div>
                )
              )}
            </Card>
          )}
        </fieldset>

        <div className="rounded-lg border border-border bg-canvas">
          <button
            type="button"
            aria-expanded={showMoreOptions}
            onClick={onToggleMoreOptions}
            className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-left transition-colors hover:bg-surface"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                <span>Advanced security &amp; compliance</span>
              </div>
              {!showMoreOptions && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeChips.length > 0 ? (
                    activeChips.map((chip) => (
                      <Badge key={chip} variant="accent" size="sm">
                        {chip}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-[11px] text-muted">
                      PIN protection, Privacy Curtain, Sign-Off Receipt, presets,
                      labels &amp; Client Folder
                    </span>
                  )}
                </div>
              )}
            </div>
            <span className="text-xs font-medium text-accent">
              {showMoreOptions ? "Hide options" : "Customize"}
            </span>
          </button>

          {showMoreOptions && (
            <div className="space-y-5 border-t border-border p-4">
              <SendPresetsBar
                activePreset={activeScenarioPreset}
                disabled={isSubmitting}
                onSelectPreset={onSelectScenarioPreset}
              />

              {contextSelectors}

            {matchedContact === null && (
              <>
                <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                  <Select
                    id="transfer-max-downloads"
                    label="Maximum opens allowed (optional)"
                    disabled={isSubmitting || policyForceBurn}
                    value={maxDownloads ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value;
                      onMaxDownloadsChange(raw ? Number(raw) : null);
                    }}
                  >
                    <option value="">Unlimited until timer expires</option>
                    <option
                      value="1"
                      disabled={
                        requireAttestation && requiredAttestationCount > 1
                      }
                    >
                      1 open (Delete after viewing)
                    </option>
                    <option
                      value="2"
                      disabled={
                        requireAttestation && requiredAttestationCount > 2
                      }
                    >
                      2 opens max
                    </option>
                    <option
                      value="3"
                      disabled={
                        requireAttestation && requiredAttestationCount > 3
                      }
                    >
                      3 opens max
                    </option>
                    <option
                      value="5"
                      disabled={
                        requireAttestation && requiredAttestationCount > 5
                      }
                    >
                      5 opens max
                    </option>
                    <option value="10">10 opens max</option>
                    <option value="25">25 opens max</option>
                  </Select>

                  <Input
                    id="transfer-available-at"
                    type="datetime-local"
                    label="Unlock at a future date/time (optional)"
                    monospace
                    disabled={isSubmitting}
                    value={availableAtLocal}
                    onChange={(e) => onAvailableAtChange(e.target.value)}
                  />
                </div>

                <div className="space-y-3 border-t border-border pt-4">
                  <Switch
                    id="transfer-pin-switch"
                    checked={effectivePinRequired}
                    disabled={isSubmitting || policyEnforcesPin}
                    onCheckedChange={onPinEnabledChange}
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        <span>PIN protection</span>
                        <HelpTip
                          title="Passcode lock (PIN)"
                          label="About PIN protection"
                          text="Asks the recipient for a separate passcode you share another way (like by text or phone). Permanently locks and deletes the link after 5 wrong tries."
                        />
                      </span>
                    }
                    description={
                      policyEnforcesPin
                        ? "Required by your organization security policy."
                        : "Requires a separate passcode alongside the link."
                    }
                  />

                  {effectivePinRequired && (
                    <Input
                      id="transfer-pin-input"
                      type="password"
                      label="Passcode (minimum 6 characters)"
                      autoComplete="off"
                      minLength={6}
                      monospace
                      disabled={isSubmitting}
                      value={pinInput}
                      onChange={(e) => onPinInputChange(e.target.value)}
                      placeholder="Enter 6+ character passcode"
                      error={
                        pinInput.length > 0 && pinInput.trim().length < 6
                          ? "Passcode must be at least 6 characters."
                          : undefined
                      }
                    />
                  )}
                </div>

                <div className="border-t border-border pt-4">
                  <Switch
                    id="transfer-attestation-switch"
                    checked={requireAttestation}
                    disabled={isSubmitting}
                    onCheckedChange={onRequireAttestationChange}
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        <span>Sign-Off Receipt</span>
                        <HelpTip
                          title="Sign-off receipt"
                          label="About Sign-Off Receipt"
                          text="Asks the recipient to confirm they received the exact files after opening, creating a tamper-proof receipt for your records."
                        />
                      </span>
                    }
                    description="Asks the recipient to sign a confirmation receipt after opening."
                  />

                  {requireAttestation && onRequiredAttestationCountChange && (
                    <div className="mt-4">
                      <Select
                        id="transfer-required-attestations"
                        label="Required confirmations"
                        disabled={isSubmitting}
                        value={requiredAttestationCount}
                        onChange={(e) =>
                          onRequiredAttestationCountChange(
                            Number(e.target.value),
                          )
                        }
                        hint={
                          requiredAttestationCount > 1
                            ? "Delete after viewing is disabled for multi-signer receipts so every signer can view and sign."
                            : "Sequential signatures verify the exact same unlocked files."
                        }
                      >
                        <option value={1}>
                          1 signer (single confirmation)
                        </option>
                        <option value={2}>
                          2 signers (sequential chain)
                        </option>
                        <option value={3}>
                          3 signers (sequential chain)
                        </option>
                        <option value={4}>
                          4 signers (sequential chain)
                        </option>
                        <option value={5}>
                          5 signers (sequential chain)
                        </option>
                      </Select>
                    </div>
                  )}
                </div>

                {onWatermarkPreviewChange && (
                  <div className="border-t border-border pt-4">
                    <Switch
                      id="transfer-watermark-switch"
                      checked={effectiveWatermark}
                      disabled={isSubmitting || policyEnforcesWatermark}
                      onCheckedChange={onWatermarkPreviewChange}
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          <span>Watermark safe previews</span>
                          <HelpTip
                            title="Watermarked previews"
                            label="About watermarked previews"
                            text="Places a light viewer watermark across in-browser document and image previews to discourage screenshots and casual resharing."
                          />
                        </span>
                      }
                      description={
                        policyEnforcesWatermark
                          ? "Required by your organization security policy."
                          : "Displays a faint viewer watermark across in-browser previews."
                      }
                    />
                  </div>
                )}

                {onRequireFenceViewChange && (
                  <div className="border-t border-border pt-4">
                    <Switch
                      id="transfer-fence-view-switch"
                      checked={requireFenceView}
                      disabled={isSubmitting}
                      onCheckedChange={onRequireFenceViewChange}
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          <span>Privacy Curtain</span>
                          <HelpTip
                            title="Privacy Curtain"
                            label="About Privacy Curtain"
                            text="Shows only a narrow reading band at a time on screen and blurs the document whenever the viewer switches windows or tabs."
                          />
                        </span>
                      }
                      description="Reveals only a movable reading band on screen and masks previews if the viewer switches windows."
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-fg">
                      <span>Team Approval</span>
                      <HelpTip
                        title="Multi-person approval"
                        label="About Team Approval"
                        text="On Team File Requests, requires a chosen number of teammates (for example, 2 of 3) to approve before anyone can open an uploaded file."
                      />
                    </div>
                    <p className="text-xs text-muted">
                      Available on team File Requests to require multiple
                      teammates before opening submissions.
                    </p>
                  </div>
                  <Link
                    href="/app/dropboxes"
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    Configure on File Requests
                  </Link>
                </div>

                <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                  <div>
                    <Select
                      id="transfer-reminder-offset"
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          <span>Automatic Reminders (optional)</span>
                          <HelpTip
                            title="Automatic reminder"
                            label="About Automatic Reminders"
                            text="Sends one polite reminder email if the link has not been opened before the cutoff you pick."
                          />
                        </span>
                      }
                      disabled={isSubmitting || selectedTtlSeconds <= 6 * 3600}
                      value={reminderOffsetHours}
                      onChange={(e) => {
                        const val = e.target.value as "" | "6" | "24";
                        onReminderOffsetHoursChange(val);
                        if (!val) {
                          onReminderEmailChange("");
                        }
                      }}
                    >
                      <option value="">Off</option>
                      <option
                        value="6"
                        disabled={selectedTtlSeconds <= 6 * 3600}
                      >
                        6 hours before expiry (if unopened)
                      </option>
                      <option
                        value="24"
                        disabled={selectedTtlSeconds <= 24 * 3600}
                      >
                        24 hours before expiry (if unopened)
                      </option>
                    </Select>
                  </div>

                  {reminderOffsetHours !== "" && (
                    <Input
                      id="transfer-reminder-email"
                      type="email"
                      label="Reminder email address"
                      autoComplete="email"
                      disabled={isSubmitting}
                      value={reminderEmail}
                      onChange={(e) => onReminderEmailChange(e.target.value)}
                      placeholder="recipient@example.com"
                      hint="Removed automatically once sent or opened."
                    />
                  )}
                </div>
              </>
            )}

            <div className="space-y-3 border-t border-border pt-4">
              <div>
                <p className="text-xs font-semibold text-fg">
                  Custom private label (optional)
                </p>
                <p className="text-[11px] text-muted">
                  Only visible in your own history, never shared with
                  recipients or Gateward.
                </p>
              </div>
              {!isUnlocked ? (
                <AlertBanner
                  variant="warning"
                  action={
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!canUnlockVault}
                      onClick={onOpenUnlockModal}
                      leftIcon={<LockIcon className="h-3.5 w-3.5" />}
                    >
                      Unlock account keys
                    </Button>
                  }
                >
                  Unlock your account keys to save a private label, or send
                  without one.
                </AlertBanner>
              ) : (
                <div className="space-y-3">
                  <Input
                    id="transfer-private-label"
                    type="text"
                    label="Private label"
                    maxLength={TRANSFER_LABEL_MAX_CHARS}
                    disabled={isSubmitting}
                    value={privateLabel}
                    onChange={(e) => onPrivateLabelChange(e.target.value)}
                    placeholder="e.g., Acme Corp Q4 Tax Package"
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      id="transfer-private-tags"
                      type="text"
                      label={`Tags (comma-separated, max ${TRANSFER_MAX_TAGS})`}
                      disabled={isSubmitting}
                      value={privateTagsInput}
                      onChange={(e) => onPrivateTagsChange(e.target.value)}
                      placeholder="finance, q4, acme"
                    />
                    <Input
                      id="transfer-private-note"
                      type="text"
                      label="Private note (optional)"
                      maxLength={TRANSFER_NOTE_MAX_CHARS}
                      disabled={isSubmitting}
                      value={privateNote}
                      onChange={(e) => onPrivateNoteChange(e.target.value)}
                      placeholder="Sent to CFO for review"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        </div>
      </div>
      )}
    </div>
  );
}
