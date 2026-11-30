"use client";

import Link from "next/link";
import {
  Badge,
  Button,
  Card,
  Input,
  Select,
  Switch,
} from "@/components/ui";
import {
  type AcceptedContactTarget,
  type DeliveryChannel,
  EXPIRATION_PRESETS,
  type ExpirationPresetId,
} from "@/components/send/types";
import type { PlanTier } from "@/lib/entitlements/plans";

interface SendSecurityPolicyCardProps {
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
  isSubmitting: boolean;
  onDeliveryChannelChange: (channel: DeliveryChannel) => void;
  onRecipientEmailChange: (value: string) => void;
  onSelectPreset: (id: ExpirationPresetId) => void;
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
}

export function SendSecurityPolicyCard({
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
  isSubmitting,
  onDeliveryChannelChange,
  onRecipientEmailChange,
  onSelectPreset,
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
}: SendSecurityPolicyCardProps) {
  const effectiveBurnSelected =
    EXPIRATION_PRESETS.find((p) => p.id === presetId)?.burnAfterView ?? false;
  const effectivePinRequired = policyEnforcesPin || pinEnabled;
  const effectiveWatermark = policyEnforcesWatermark || watermarkPreview;
  const effectiveMaxAllowedTtl = maxPolicyTtlSeconds
    ? Math.min(maxTtlSeconds, maxPolicyTtlSeconds)
    : maxTtlSeconds;

  const activeChips: string[] = [];
  if (matchedContact === null) {
    if (effectivePinRequired) {
      activeChips.push("Passcode lock");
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
          ? `Signed receipt (${requiredAttestationCount} signers)`
          : "Signed receipt",
      );
    }
    if (effectiveWatermark) {
      activeChips.push("Watermark preview");
    }
    if (requireFenceView) {
      activeChips.push("Fence View");
    }
    if (reminderOffsetHours !== "") {
      activeChips.push(`Unviewed reminder (${reminderOffsetHours}h)`);
    }
  }

  return (
    <div className="space-y-5">
      <fieldset disabled={isSubmitting}>
        <legend className="text-xs font-medium text-fg-secondary">
          How they&apos;ll receive it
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
            className={`rounded-md border px-4 py-3 text-left transition-colors ${
              policyRequireSplitKeyEmail
                ? "cursor-not-allowed border-border/60 bg-surface-subtle/50 text-muted opacity-60"
                : deliveryChannel === "magic_link"
                  ? "cursor-pointer border-accent bg-accent/10 text-fg"
                  : "cursor-pointer border-border bg-surface-subtle text-fg-secondary hover:border-border-strong hover:text-fg"
            }`}
          >
            <div className="text-xs font-semibold text-accent">
              Copy private link
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              Creates a private URL you can paste into chat, SMS, or email yourself.
            </div>
          </button>

          <button
            type="button"
            onClick={() => onDeliveryChannelChange("email")}
            className={`cursor-pointer rounded-md border px-4 py-3 text-left transition-colors ${
              deliveryChannel === "email"
                ? "border-accent bg-accent/10 text-fg"
                : "border-border bg-surface-subtle text-fg-secondary hover:border-border-strong hover:text-fg"
            }`}
          >
            <div className="text-xs font-semibold text-accent">
              Send via email
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              Verifies the recipient with a 6-digit email code (or drops directly to a contact).
            </div>
          </button>
        </div>

        {deliveryChannel === "email" && (
          <Card variant="subtle" padding="sm" className="mt-4 space-y-3">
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
                  {matchedContact.fingerprintVerified
                    ? "Verified pairing. Delivered directly to their encrypted inbox."
                    : "Accepted pairing. Delivered directly to their encrypted inbox."}
                </span>
              </div>
            ) : (
              normalizedEmail.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="accent" size="sm">
                    Email verification required
                  </Badge>
                  <span className="text-muted">
                    Recipient will confirm a 6-digit email code before unlocking.
                  </span>
                </div>
              )
            )}
          </Card>
        )}
      </fieldset>

      <fieldset disabled={isSubmitting}>
        <legend className="text-xs font-medium text-fg-secondary">
          Automatically delete after
        </legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-5">
          {EXPIRATION_PRESETS.map((preset) => {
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
                className={`rounded-md border px-3 py-2.5 text-left transition-colors ${
                  isDisabled
                    ? "cursor-not-allowed border-border/60 bg-surface-subtle/50 text-muted opacity-60"
                    : active
                      ? preset.burnAfterView
                        ? "cursor-pointer border-warning bg-warning/10 text-warning-fg"
                        : "cursor-pointer border-accent bg-accent/10 text-accent"
                      : "cursor-pointer border-border bg-surface-subtle text-fg-secondary hover:border-border-strong hover:text-fg"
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
        {planTier === "free" && effectiveMaxAllowedTtl <= 86400 && (
          <p className="mt-2 text-xs text-muted">
            Free plan allows up to 24 hours (or 7 days unopened for Delete after
            viewing).{" "}
            <Link
              href="/app/billing"
              className="text-accent underline-offset-2 hover:underline"
            >
              Upgrade to Pro for 3-day and 7-day windows
            </Link>
            .
          </p>
        )}
      </fieldset>

      {/* Guardrail #1: Show passcode input immediately outside collapsed drawer whenever High Security or org policy requires it */}
      {matchedContact === null && effectivePinRequired && (
        <Card variant="subtle" padding="sm" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-fg">
                Passcode lock active
              </p>
              <p className="text-[11px] text-muted">
                {policyEnforcesPin
                  ? "Required by your organization policy. Locks permanently after 5 wrong guesses."
                  : "Share this passcode separately (SMS or phone). Locks permanently after 5 wrong guesses."}
              </p>
            </div>
            {!policyEnforcesPin && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isSubmitting}
                onClick={() => onPinEnabledChange(false)}
              >
                Remove
              </Button>
            )}
          </div>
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
          />
        </Card>
      )}

      {matchedContact === null && (
        <div className="rounded-md border border-border bg-surface-subtle">
          <button
            type="button"
            aria-expanded={showMoreOptions}
            onClick={onToggleMoreOptions}
            className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                <span>More security &amp; delivery options</span>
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
                      Optional download cap, scheduled release, passcode, signed
                      receipt, watermark &amp; reminder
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
            <div className="space-y-4 border-t border-border p-4">
              <div className="grid gap-4 sm:grid-cols-2">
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
                    disabled={requireAttestation && requiredAttestationCount > 1}
                  >
                    1 open (Delete after viewing)
                  </option>
                  <option
                    value="2"
                    disabled={requireAttestation && requiredAttestationCount > 2}
                  >
                    2 opens max
                  </option>
                  <option
                    value="3"
                    disabled={requireAttestation && requiredAttestationCount > 3}
                  >
                    3 opens max
                  </option>
                  <option
                    value="5"
                    disabled={requireAttestation && requiredAttestationCount > 5}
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

              <div className="border-t border-border pt-4">
                <Switch
                  id="transfer-pin-switch"
                  checked={effectivePinRequired}
                  disabled={isSubmitting || policyEnforcesPin}
                  onCheckedChange={onPinEnabledChange}
                  label="Require a separate passcode"
                  description={
                    policyEnforcesPin
                      ? "Required by organization security policy."
                      : "Adds a shared secret passcode required alongside the link."
                  }
                />
              </div>

              <div className="border-t border-border pt-4">
                <Switch
                  id="transfer-attestation-switch"
                  checked={requireAttestation}
                  disabled={isSubmitting}
                  onCheckedChange={onRequireAttestationChange}
                  label="Require signed delivery confirmation"
                  description="Asks the recipient to sign a tamper-proof confirmation receipt after opening."
                />

                {requireAttestation && onRequiredAttestationCountChange && (
                  <div className="mt-4">
                    <Select
                      id="transfer-required-attestations"
                      label="Required confirmations"
                      disabled={isSubmitting}
                      value={requiredAttestationCount}
                      onChange={(e) =>
                        onRequiredAttestationCountChange(Number(e.target.value))
                      }
                      hint={
                        requiredAttestationCount > 1
                          ? "Delete after viewing is disabled for multi-signer receipts so every signer can view and sign."
                          : "Sequential signatures verify the exact same unlocked files."
                      }
                    >
                      <option value={1}>1 signer (single confirmation)</option>
                      <option value={2}>2 signers (sequential chain)</option>
                      <option value={3}>3 signers (sequential chain)</option>
                      <option value={4}>4 signers (sequential chain)</option>
                      <option value={5}>5 signers (sequential chain)</option>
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
                    label="Watermark safe previews"
                    description={
                      policyEnforcesWatermark
                        ? "Required by organization security policy."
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
                    label="Fence View focus curtain"
                    description="Reveals only a movable reading band on screen and masks previews automatically if the viewer switches windows. Deterrent against shoulder-surfing and casual screenshots."
                  />
                </div>
              )}

              <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                <Select
                  id="transfer-reminder-offset"
                  label="Unviewed reminder (optional)"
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
                  <option value="6" disabled={selectedTtlSeconds <= 6 * 3600}>
                    6 hours before expiry (if unopened)
                  </option>
                  <option value="24" disabled={selectedTtlSeconds <= 24 * 3600}>
                    24 hours before expiry (if unopened)
                  </option>
                </Select>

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
            </div>
          )}
        </div>
      )}
    </div>
  );
}
