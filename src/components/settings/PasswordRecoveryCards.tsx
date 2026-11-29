"use client";

import {
  AlertBanner,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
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
  return (
    <>
      <Card className={highlightPasskeyReset ? "border-accent/40" : ""}>
        <CardHeader>
          <p className="text-xs font-semibold text-accent">
            Tier 1 Recovery · Zero data loss
          </p>
          <CardTitle>Passkey-assisted password reset</CardTitle>
          <CardDescription>
            Forgot your current password? Unwrap your vault using a PRF-enrolled
            Passkey and set a new password while keeping every X25519 identity
            key and dashboard label intact.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {!hasPrfPasskeys && !canUnlockWithPasskeyPrf ? (
            <AlertBanner variant="info">
              Enroll Passkey Vault Unlock (PRF) in the{" "}
              <strong>Passkeys &amp; PRF</strong> tab to enable zero-data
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
            onClick={onRegenerateEmergencyKit}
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
            Re-wraps your X25519 identity key and all encrypted dashboard labels
            locally in browser RAM before committing atomically to Postgres.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {!canChangePassword ? (
            <AlertBanner variant="info">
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
    </>
  );
}
