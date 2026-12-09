"use client";

import { useState } from "react";
import { QrCodeSvg } from "@/components/shared/QrCodeSvg";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  Input,
  KeyIcon,
  ShieldIcon,
} from "@/components/ui";

export interface TotpMfaInitialState {
  readonly enabled: boolean;
  readonly enabledAt: string | null;
  readonly remainingBackupCodes: number;
}

interface PendingSetup {
  readonly secret: string;
  readonly otpauthUri: string;
}

export function TotpMfaCard({
  initialState,
  onEnabledChange,
}: {
  readonly initialState: TotpMfaInitialState;
  readonly onEnabledChange?: (enabled: boolean) => void;
}) {
  const [enabled, setEnabled] = useState(initialState.enabled);
  const [enabledAt, setEnabledAt] = useState<string | null>(
    initialState.enabledAt,
  );
  const [remainingBackupCodes, setRemainingBackupCodes] = useState(
    initialState.remainingBackupCodes,
  );

  const [pendingSetup, setPendingSetup] = useState<PendingSetup | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [manageMode, setManageMode] = useState<
    "idle" | "regenerate" | "disable"
  >("idle");
  const [manageCode, setManageCode] = useState("");
  const [revealedBackupCodes, setRevealedBackupCodes] = useState<
    string[] | null
  >(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function handleStartSetup() {
    setBusyAction("setup");
    setErrorMessage(null);
    setStatusMessage(null);
    setRevealedBackupCodes(null);

    try {
      const res = await fetch("/api/account/mfa/totp/setup", {
        method: "POST",
      });
      const data = (await res.json().catch(() => null)) as {
        secret?: string;
        otpauth_uri?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.secret || !data?.otpauth_uri) {
        throw new Error(
          data?.error ?? "Unable to start authenticator app setup.",
        );
      }
      setPendingSetup({
        secret: data.secret,
        otpauthUri: data.otpauth_uri,
      });
      setVerifyCode("");
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to start authenticator app setup.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerifyEnrollment(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusyAction("verify");
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/account/mfa/totp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: verifyCode.trim() }),
      });
      const data = (await res.json().catch(() => null)) as {
        enabled?: boolean;
        enabled_at?: string;
        backup_codes?: string[];
        remaining_backup_codes?: number;
        revoked_api_keys?: number;
        error?: string;
      } | null;
      if (!res.ok || !data?.enabled) {
        throw new Error(data?.error ?? "Verification code did not match.");
      }

      setEnabled(true);
      onEnabledChange?.(true);
      setEnabledAt(data.enabled_at ?? new Date().toISOString());
      setRemainingBackupCodes(
        data.remaining_backup_codes ?? data.backup_codes?.length ?? 8,
      );
      setRevealedBackupCodes(data.backup_codes ?? null);
      setPendingSetup(null);
      setVerifyCode("");
      const revokedNote =
        data.revoked_api_keys && data.revoked_api_keys > 0
          ? ` ${data.revoked_api_keys} active API key(s) were revoked.`
          : "";
      setStatusMessage(
        `Authenticator app MFA is now active. Save your single-use backup codes below.${revokedNote}`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to verify 6-digit code.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegenerateBackupCodes(
    e: React.FormEvent<HTMLFormElement>,
  ) {
    e.preventDefault();
    setBusyAction("regenerate");
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/account/mfa/totp/backup-codes/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: manageCode.trim() }),
      });
      const data = (await res.json().catch(() => null)) as {
        backup_codes?: string[];
        remaining_backup_codes?: number;
        error?: string;
      } | null;
      if (!res.ok || !data?.backup_codes) {
        throw new Error(
          data?.error ?? "Unable to regenerate recovery backup codes.",
        );
      }

      setRevealedBackupCodes(data.backup_codes);
      setRemainingBackupCodes(
        data.remaining_backup_codes ?? data.backup_codes.length,
      );
      setManageMode("idle");
      setManageCode("");
      setStatusMessage(
        "Generated 8 new single-use backup codes. Your previous unused codes have been invalidated.",
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to regenerate backup codes.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDisableTotp(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusyAction("disable");
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/account/mfa/totp/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: manageCode.trim() }),
      });
      const data = (await res.json().catch(() => null)) as {
        enabled?: boolean;
        revoked_api_keys?: number;
        error?: string;
      } | null;
      if (!res.ok || data?.enabled !== false) {
        throw new Error(data?.error ?? "Unable to disable authenticator MFA.");
      }

      setEnabled(false);
      onEnabledChange?.(false);
      setEnabledAt(null);
      setRemainingBackupCodes(0);
      setRevealedBackupCodes(null);
      setManageMode("idle");
      setManageCode("");
      const revokedNote =
        data.revoked_api_keys && data.revoked_api_keys > 0
          ? ` ${data.revoked_api_keys} active API key(s) were revoked.`
          : "";
      setStatusMessage(
        `Authenticator app MFA has been disabled on your account.${revokedNote}`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to disable authenticator MFA.",
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldIcon className="h-4 w-4 text-accent" />
            <CardTitle>Authenticator app (TOTP MFA)</CardTitle>
          </div>
          <Badge variant={enabled ? "accent" : "neutral"} size="sm" dot={enabled}>
            {enabled ? "Enabled" : "Not enabled"}
          </Badge>
        </div>
        <CardDescription>
          Add a 6-digit authenticator app check (1Password, Google Authenticator,
          Authy, or Bitwarden) to password sign-in alongside your WebAuthn
          Passkeys.
        </CardDescription>
      </CardHeader>

      <CardContent className="mt-5 space-y-5">
        {errorMessage && (
          <AlertBanner
            variant="danger"
            onDismiss={() => setErrorMessage(null)}
          >
            {errorMessage}
          </AlertBanner>
        )}

        {statusMessage && (
          <AlertBanner
            variant="success"
            onDismiss={() => setStatusMessage(null)}
          >
            {statusMessage}
          </AlertBanner>
        )}

        {revealedBackupCodes && revealedBackupCodes.length > 0 && (
          <div className="space-y-3 rounded-xl border border-border bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-fg">
                  Save your single-use backup codes
                </p>
                <p className="text-xs text-fg-secondary">
                  These codes are shown only once. Store them in your password
                  manager or offline vault.
                </p>
              </div>
              <CopyButton
                value={revealedBackupCodes.join("\n")}
                label="Copy all codes"
                copiedLabel="Copied"
                sensitive
                autoClearSeconds={60}
                size="sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {revealedBackupCodes.map((code) => (
                <code
                  key={code}
                  className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-center font-mono text-xs font-medium text-fg"
                >
                  {code}
                </code>
              ))}
            </div>
          </div>
        )}

        {!enabled && !pendingSetup && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface-subtle p-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-fg">
                Protect password sign-in with time-based 6-digit codes
              </p>
              <p className="text-xs text-fg-secondary">
                Includes 8 single-use backup codes in case you lose access to
                your authenticator device.
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={busyAction === "setup"}
              loadingLabel="Preparing QR..."
              onClick={() => void handleStartSetup()}
            >
              Set up authenticator app
            </Button>
          </div>
        )}

        {!enabled && pendingSetup && (
          <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4">
            <div className="grid gap-5 md:grid-cols-[auto_1fr]">
              <div className="flex justify-center">
                <QrCodeSvg
                  value={pendingSetup.otpauthUri}
                  label="Authenticator app QR code"
                  className="h-48 w-48 rounded-xl border border-border bg-white p-2 shadow-2xs"
                />
              </div>
              <div className="space-y-3">
                <div>
                  <p className="text-sm font-semibold text-fg">
                    1. Scan QR code in your authenticator app
                  </p>
                  <p className="mt-1 text-xs text-fg-secondary">
                    If you cannot scan the QR code, enter this setup key
                    manually (SHA-1, 6 digits, 30 seconds):
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2">
                  <code className="min-w-0 flex-1 break-all font-mono text-xs text-fg">
                    {pendingSetup.secret}
                  </code>
                  <CopyButton
                    value={pendingSetup.secret}
                    label="Copy key"
                    copiedLabel="Copied"
                    sensitive
                    autoClearSeconds={30}
                    size="sm"
                  />
                </div>

                <form
                  onSubmit={(e) => void handleVerifyEnrollment(e)}
                  className="space-y-3 pt-1"
                >
                  <Input
                    id="totp-enroll-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    label="2. Enter the 6-digit code to confirm"
                    placeholder="123456"
                    required
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={busyAction === "verify"}
                      loadingLabel="Verifying..."
                    >
                      Verify &amp; enable MFA
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() => {
                        setPendingSetup(null);
                        setVerifyCode("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}

        {enabled && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-fg">
                  Authenticator app active
                  {enabledAt
                    ? ` · enabled ${new Date(enabledAt).toLocaleDateString()}`
                    : ""}
                </p>
                <p className="text-xs text-fg-secondary">
                  {remainingBackupCodes} of 8 single-use backup codes remaining.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => {
                    setManageMode((prev) =>
                      prev === "regenerate" ? "idle" : "regenerate",
                    );
                    setManageCode("");
                    setErrorMessage(null);
                  }}
                >
                  Regenerate backup codes
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => {
                    setManageMode((prev) =>
                      prev === "disable" ? "idle" : "disable",
                    );
                    setManageCode("");
                    setErrorMessage(null);
                  }}
                >
                  Disable MFA
                </Button>
              </div>
            </div>

            {manageMode === "regenerate" && (
              <form
                onSubmit={(e) => void handleRegenerateBackupCodes(e)}
                className="space-y-3 rounded-xl border border-border bg-surface p-4"
              >
                <p className="text-xs text-fg-secondary">
                  Enter a fresh 6-digit code from your authenticator app to
                  replace all existing backup codes.
                </p>
                <Input
                  id="totp-regen-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  label="Current 6-digit authenticator code"
                  placeholder="123456"
                  required
                  value={manageCode}
                  onChange={(e) => setManageCode(e.target.value)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={busyAction === "regenerate"}
                    loadingLabel="Regenerating..."
                  >
                    Generate new backup codes
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={() => {
                      setManageMode("idle");
                      setManageCode("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}

            {manageMode === "disable" && (
              <form
                onSubmit={(e) => void handleDisableTotp(e)}
                className="space-y-3 rounded-xl border border-border bg-surface p-4"
              >
                <p className="text-xs text-fg-secondary">
                  Confirm with a 6-digit authenticator code or an unused backup
                  code. Disabling MFA also revokes any active{" "}
                  <code className="font-mono text-[11px]">gw_live_*</code> API
                  keys.
                </p>
                <Input
                  id="totp-disable-code"
                  type="text"
                  autoComplete="one-time-code"
                  label="Authenticator code or backup code"
                  placeholder="123456 or XXXXX-XXXXX"
                  required
                  value={manageCode}
                  onChange={(e) => setManageCode(e.target.value)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    variant="danger"
                    size="sm"
                    loading={busyAction === "disable"}
                    loadingLabel="Disabling..."
                  >
                    Confirm &amp; disable MFA
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={() => {
                      setManageMode("idle");
                      setManageCode("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        <p className="inline-flex items-center gap-1.5 text-xs text-muted">
          <KeyIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span>
            WebAuthn Passkeys and Authenticator App codes protect your workspace
            independently — having both enrolled keeps a backup if one device is
            unavailable.
          </span>
        </p>
      </CardContent>
    </Card>
  );
}
