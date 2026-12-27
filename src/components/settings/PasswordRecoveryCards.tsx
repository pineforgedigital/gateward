"use client";

import { useState } from "react";
import {
  AlertBanner,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmModal,
  FingerprintIcon,
  Input,
  KeyIcon,
} from "@/components/ui";

interface PasswordRecoveryCardsProps {
  highlightPasskeyReset: boolean;
  hasPrfPasskeys: boolean;
  canUnlockWithPasskeyPrf: boolean;
  isUnlocked: boolean;
  prfNewPassword: string;
  onPrfNewPasswordChange: (value: string) => void;
  prfConfirmPassword: string;
  onPrfConfirmPasswordChange: (value: string) => void;
  resettingViaPasskey: boolean;
  prfResetError: string | null;
  onDismissPrfError: () => void;
  prfResetSuccess: string | null;
  onDismissPrfSuccess: () => void;
  onSubmitPasskeyReset: (e: React.FormEvent) => void;
  rotatingRecoveryKey: boolean;
  recoveryRotateError: string | null;
  onDismissRecoveryError: () => void;
  lastRotatedAt: string | null;
  onRegenerateEmergencyKit: () => void;
  canChangePassword: boolean;
  currentPassword: string;
  onCurrentPasswordChange: (value: string) => void;
  newPassword: string;
  onNewPasswordChange: (value: string) => void;
  confirmPassword: string;
  onConfirmPasswordChange: (value: string) => void;
  changingPassword: boolean;
  passwordError: string | null;
  onDismissPasswordError: () => void;
  passwordSuccess: string | null;
  onDismissPasswordSuccess: () => void;
  onSubmitChangePassword: (e: React.FormEvent) => void;
}

export function PasswordRecoveryCards({
  highlightPasskeyReset,
  hasPrfPasskeys,
  canUnlockWithPasskeyPrf,
  isUnlocked,
  prfNewPassword,
  onPrfNewPasswordChange,
  prfConfirmPassword,
  onPrfConfirmPasswordChange,
  resettingViaPasskey,
  prfResetError,
  onDismissPrfError,
  prfResetSuccess,
  onDismissPrfSuccess,
  onSubmitPasskeyReset,
  rotatingRecoveryKey,
  recoveryRotateError,
  onDismissRecoveryError,
  lastRotatedAt,
  onRegenerateEmergencyKit,
  canChangePassword,
  currentPassword,
  onCurrentPasswordChange,
  newPassword,
  onNewPasswordChange,
  confirmPassword,
  onConfirmPasswordChange,
  changingPassword,
  passwordError,
  onDismissPasswordError,
  passwordSuccess,
  onDismissPasswordSuccess,
  onSubmitChangePassword,
}: PasswordRecoveryCardsProps) {
  const [confirmKitOpen, setConfirmKitOpen] = useState(false);

  return (
    <>
      <Card className={highlightPasskeyReset ? "border-accent/40" : ""}>
        <CardHeader>
          <p className="text-xs font-semibold text-accent">
            Tier 1 Recovery · Zero data loss
          </p>
          <CardTitle>Passkey-assisted password reset</CardTitle>
          <CardDescription>
            Forgot your current password? Unlock your vault using an enrolled
            Passkey and set a new password while keeping every private identity
            key and dashboard label intact.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {!hasPrfPasskeys && !canUnlockWithPasskeyPrf ? (
            <AlertBanner variant="neutral">
              Enroll Passkey Vault Unlock (PRF) in the{" "}
              <strong>Passkeys &amp; MFA</strong> tab to enable zero-data
              password reset without entering your old password.
            </AlertBanner>
          ) : (
            <form onSubmit={onSubmitPasskeyReset} className="space-y-4">
              {prfResetError && (
                <AlertBanner variant="danger" onDismiss={onDismissPrfError}>
                  {prfResetError}
                </AlertBanner>
              )}
              {prfResetSuccess && (
                <AlertBanner variant="success" onDismiss={onDismissPrfSuccess}>
                  {prfResetSuccess}
                </AlertBanner>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  id="prf-new-password"
                  label="New password (12+ chars)"
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={prfNewPassword}
                  onChange={(e) => onPrfNewPasswordChange(e.target.value)}
                />
                <Input
                  id="prf-confirm-password"
                  label="Confirm new password"
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={prfConfirmPassword}
                  onChange={(e) => onPrfConfirmPasswordChange(e.target.value)}
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={resettingViaPasskey}
                disabled={resettingViaPasskey}
                leftIcon={<FingerprintIcon className="h-3.5 w-3.5" />}
              >
                {resettingViaPasskey
                  ? "Verifying Passkey & Updating..."
                  : isUnlocked
                    ? "Set new password using unlocked vault"
                    : "Verify Passkey & Set New Password"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-accent">
              Tier 2 Recovery · Offline backup
            </p>
            <CardTitle>Emergency Kit &amp; Recovery Key</CardTitle>
            <CardDescription>
              Generate a fresh 256-bit Recovery Key and print or download an
              offline Emergency Kit. Regenerating immediately invalidates your
              previous Recovery Key.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={rotatingRecoveryKey}
            disabled={rotatingRecoveryKey}
            leftIcon={<KeyIcon className="h-3.5 w-3.5" />}
            onClick={() => {
              if (!isUnlocked) {
                onRegenerateEmergencyKit();
              } else {
                setConfirmKitOpen(true);
              }
            }}
          >
            {rotatingRecoveryKey
              ? "Generating kit..."
              : isUnlocked
                ? "Regenerate & Print Emergency Kit"
                : "Unlock vault to regenerate kit"}
          </Button>
        </CardHeader>

        <CardContent className="space-y-3">
          {recoveryRotateError && (
            <AlertBanner variant="danger" onDismiss={onDismissRecoveryError}>
              {recoveryRotateError}
            </AlertBanner>
          )}
          <p className="text-xs text-muted">
            {lastRotatedAt
              ? `Last rotated on ${new Date(lastRotatedAt).toLocaleString()}.`
              : "Using the Recovery Key created during initial account signup."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <p className="text-xs font-semibold text-accent">Key Rotation</p>
          <CardTitle>Change account password</CardTitle>
          <CardDescription>
            Safely re-protects your private workspace keys and encrypted dashboard
            labels locally in your browser before updating your account.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {!canChangePassword ? (
            <AlertBanner variant="neutral">
              Password rotation is unavailable because this account uses
              Passkey-only enrollment without a password verifier.
            </AlertBanner>
          ) : (
            <form onSubmit={onSubmitChangePassword} className="space-y-4">
              {passwordError && (
                <AlertBanner variant="danger" onDismiss={onDismissPasswordError}>
                  {passwordError}
                </AlertBanner>
              )}
              {passwordSuccess && (
                <AlertBanner
                  variant="success"
                  onDismiss={onDismissPasswordSuccess}
                >
                  {passwordSuccess}
                </AlertBanner>
              )}

              <div className="grid gap-4 sm:grid-cols-3">
                <Input
                  label="Current password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => onCurrentPasswordChange(e.target.value)}
                />
                <Input
                  label="New password (12+ chars)"
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => onNewPasswordChange(e.target.value)}
                />
                <Input
                  label="Confirm new password"
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => onConfirmPasswordChange(e.target.value)}
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={changingPassword}
                disabled={changingPassword}
              >
                {changingPassword
                  ? "Re-wrapping keys & rotating..."
                  : "Rotate password & re-wrap vault"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
      <ConfirmModal
        isOpen={confirmKitOpen}
        onClose={() => {
          if (!rotatingRecoveryKey) setConfirmKitOpen(false);
        }}
        eyebrow="Rotate Recovery Key"
        title="Generate a new Emergency Kit & Recovery Key?"
        description="This immediately invalidates your previous printed or saved Recovery Key. Save the newly generated Emergency Kit before closing the next screen."
        confirmLabel="Regenerate Recovery Key"
        variant="primary"
        loading={rotatingRecoveryKey}
        loadingLabel="Generating kit..."
        onConfirm={() => {
          setConfirmKitOpen(false);
          onRegenerateEmergencyKit();
        }}
      />
    </>
  );
}
