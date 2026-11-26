"use client";

import Link from "next/link";
import {
  Badge,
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
  planTier: PlanTier;
  maxDownloads: number | null;
  availableAtLocal: string;
  pinEnabled: boolean;
  pinInput: string;
  requireAttestation: boolean;
  requiredAttestationCount?: number;
  watermarkPreview?: boolean;
  policyEnforcesWatermark?: boolean;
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
  planTier,
  maxDownloads,
  availableAtLocal,
  pinEnabled,
  pinInput,
  requireAttestation,
  requiredAttestationCount = 1,
  watermarkPreview = false,
  policyEnforcesWatermark = false,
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
  onReminderOffsetHoursChange,
  onReminderEmailChange,
}: SendSecurityPolicyCardProps) {
  return (
    <div className="space-y-5">
      <fieldset disabled={isSubmitting}>
        <legend className="font-mono text-[11px] font-medium tracking-wider text-muted uppercase">
          Delivery Channel
        </legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onDeliveryChannelChange("magic_link")}
            className={`cursor-pointer rounded-md border px-4 py-3 text-left transition-colors ${
              deliveryChannel === "magic_link"
                ? "border-accent bg-accent/10 text-fg"
                : "border-border bg-surface-subtle text-fg-secondary hover:border-border-strong hover:text-fg"
            }`}
          >
            <div className="text-xs font-semibold text-accent">
              Copy Magic Link
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              Generate a #fragment URL to paste into Slack, SMS, or email
              yourself.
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
              Send via Email
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              Two-Key Turn OTP for external recipients, or zero-key alert for
              Verified Contacts.
            </div>
          </button>
        </div>

        {deliveryChannel === "email" && (
          <Card variant="subtle" padding="sm" className="mt-4 space-y-3">
            <Input
              id="recipient-email-input"
              type="email"
              label="Recipient Email Address"
              required
              value={recipientEmail}
              onChange={(e) => onRecipientEmailChange(e.target.value)}
              placeholder="client@company.com"
            />

            {acceptedContacts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[10px] text-muted uppercase">
                  Contacts:
                </span>
                {acceptedContacts.slice(0, 5).map((contact) => (
                  <button
                    key={contact.contactUserId}
                    type="button"
                    onClick={() => onRecipientEmailChange(contact.email)}
                    className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                      matchedContact?.contactUserId === contact.contactUserId
                        ? "border-accent/50 bg-accent/10 text-accent"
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
                  Verified Contact · X25519 Inbox Drop
                </Badge>
                <span className="text-muted">
                  {matchedContact.fingerprintVerified
                    ? "Fingerprint verified. Zero keys will be emailed."
                    : "Accepted pairing (fingerprint unverified). Zero keys will be emailed."}
                </span>
              </div>
            ) : (
              normalizedEmail.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="accent" size="sm">
                    Split-Key Email Delivery
                  </Badge>
                  <span className="text-muted">
                    Two-Key Turn: email sends KeyA; Gateward holds KeyB behind a
                    6-digit email OTP.
                  </span>
                </div>
              )
            )}
          </Card>
        )}
      </fieldset>

      <fieldset disabled={isSubmitting}>
        <legend className="font-mono text-[11px] font-medium tracking-wider text-muted uppercase">
          Self-Destruct Timer
        </legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-5">
          {EXPIRATION_PRESETS.map((preset) => {
            const active = preset.id === presetId;
            const multiSignerBlocksBurn =
              preset.burnAfterView &&
              requireAttestation &&
              requiredAttestationCount > 1;
            const requiresUpgrade =
              (!preset.burnAfterView && preset.ttlSeconds > maxTtlSeconds) ||
              multiSignerBlocksBurn;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={requiresUpgrade}
                title={
                  multiSignerBlocksBurn
                    ? "Disabled for multi-party attestations so all signers can reveal."
                    : undefined
                }
                onClick={() => onSelectPreset(preset.id)}
                className={`rounded-md border px-3 py-2.5 text-left transition-colors ${
                  requiresUpgrade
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
        {planTier === "free" && (
          <p className="mt-2 text-xs text-muted">
            Free plan allows up to 24h non-burn retention (Burn After Viewing
            7-day unopened window is always free).{" "}
            <Link
              href="/app/billing"
              className="text-accent underline-offset-2 hover:underline"
            >
              Upgrade to Pro for 3d / 7d timers
            </Link>
            .
          </p>
        )}
      </fieldset>

      {matchedContact === null && (
        <div className="grid gap-4 rounded-md border border-border bg-surface-subtle p-4 sm:grid-cols-2">
          <Select
            id="transfer-max-downloads"
            label="Exact Download Budget (Optional)"
            disabled={isSubmitting}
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
              1 download (Burn After View)
            </option>
            <option
              value="2"
              disabled={requireAttestation && requiredAttestationCount > 2}
            >
              2 downloads max
            </option>
            <option
              value="3"
              disabled={requireAttestation && requiredAttestationCount > 3}
            >
              3 downloads max
            </option>
            <option
              value="5"
              disabled={requireAttestation && requiredAttestationCount > 5}
            >
              5 downloads max
            </option>
            <option value="10">10 downloads max</option>
            <option value="25">25 downloads max</option>
          </Select>

          <Input
            id="transfer-available-at"
            type="datetime-local"
            label="Schedule Release / Embargo (Optional)"
            monospace
            disabled={isSubmitting}
            value={availableAtLocal}
            onChange={(e) => onAvailableAtChange(e.target.value)}
          />
        </div>
      )}

      {matchedContact === null && (
        <Card variant="subtle" padding="sm" className="space-y-4">
          <Switch
            id="transfer-pin-switch"
            checked={pinEnabled}
            disabled={isSubmitting}
            onCheckedChange={onPinEnabledChange}
            label="Require 2FA PIN / Passcode (Optional)"
            description="Binds payload encryption to an out-of-band PIN and auto-burns after 5 failed attempts."
          />

          {pinEnabled && (
            <div className="border-t border-border pt-4">
              <Input
                id="transfer-pin-input"
                type="password"
                label="2FA PIN (minimum 6 characters)"
                autoComplete="off"
                minLength={6}
                monospace
                disabled={isSubmitting}
                value={pinInput}
                onChange={(e) => onPinInputChange(e.target.value)}
                placeholder="Enter 6+ digit PIN or passcode"
              />
            </div>
          )}
        </Card>
      )}

      {matchedContact === null && (
        <Card variant="subtle" padding="sm" className="space-y-4">
          <Switch
            id="transfer-attestation-switch"
            checked={requireAttestation}
            disabled={isSubmitting}
            onCheckedChange={onRequireAttestationChange}
            label="Require recipient attestation (Ed25519)"
            description="Prompts the recipient after decryption to sign a server-timestamped SHA-256 receipt of the unlocked files."
          />

          {requireAttestation && onRequiredAttestationCountChange && (
            <div className="border-t border-border pt-4">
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
                    ? "Burn After View is disabled for multi-party attestations so every required signer can reveal and sign sequentially."
                    : "Sequential Ed25519 signatures link over the exact same decrypted payload SHA-256."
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

          {onWatermarkPreviewChange && (
            <div className="border-t border-border pt-4">
              <Switch
                id="transfer-watermark-switch"
                checked={policyEnforcesWatermark || watermarkPreview}
                disabled={isSubmitting || policyEnforcesWatermark}
                onCheckedChange={onWatermarkPreviewChange}
                label="Watermark in-browser RAM previews"
                description={
                  policyEnforcesWatermark
                    ? "Required by organization security policy."
                    : "Applies a diagonal non-secret trace overlay across text, image, and PDF previews inside RAM."
                }
              />
            </div>
          )}

          <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
            <Select
              id="transfer-reminder-offset"
              label="Expiry & unviewed reminder (optional)"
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
                6 hours before expiry (if unviewed)
              </option>
              <option value="24" disabled={selectedTtlSeconds <= 24 * 3600}>
                24 hours before expiry (if unviewed)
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
                hint="Scrubbed automatically once sent or when decrypted."
              />
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
