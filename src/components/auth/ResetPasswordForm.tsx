"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  CheckCircleIcon,
  CopyButton,
  DownloadIcon,
  Input,
  KeyIcon,
  ProgressBar,
} from "@/components/ui";
import {
  deriveSplitPasswordKeys,
  encodeBase64Url,
  generateIdentityKeyPair,
  generateKdfSalt,
  generateRecoveryKey,
  wrapPrivateKeyWithKek,
  wrapPrivateKeyWithRecoveryKey,
} from "@/lib/crypto";
import {
  consumeUrlToken,
  forgetFragmentKey,
  scheduleFragmentKeyEviction,
} from "@/lib/security/fragment-key-cache";

const RESET_TOKEN_SCOPE = "auth:password-reset";

interface PreparedResetBundle {
  kdfSaltB64: string;
  authVerifierB64: string;
  publicKeyB64: string;
  encryptedPrivateKeyB64: string;
  recoveryEncryptedPrivateKeyB64: string;
  recoveryKeyFormatted: string;
}

export function ResetPasswordForm() {
  const [token, setToken] = useState<string | null>(null);
  const [validating, setValidating] = useState(true);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [prepared, setPrepared] = useState<PreparedResetBundle | null>(null);
  const [hasSavedKit, setHasSavedKit] = useState(false);
  const [kitConfirmed, setKitConfirmed] = useState(false);

  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<{
    keyVersion: number;
    revokedSessions: number;
    clearedPrfCount: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const handlePageHide = () => {
      forgetFragmentKey(RESET_TOKEN_SCOPE);
    };
    window.addEventListener("pagehide", handlePageHide);

    const resolved = consumeUrlToken(RESET_TOKEN_SCOPE, {
      queryParam: "token",
      cleanPath: "/reset-password",
    });

    void (async () => {
      await Promise.resolve();
      if (!active) return;

      if (!resolved) {
        setTokenError("No password reset token was found in this link.");
        setValidating(false);
        return;
      }

      setToken(resolved);
      try {
        const res = await fetch("/api/auth/password-reset/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: resolved }),
        });
        const data = (await res.json().catch(() => null)) as {
          valid?: boolean;
          error?: string;
        } | null;
        if (!active) return;
        if (!res.ok || !data?.valid) {
          setTokenError(
            data?.error ??
              "This password reset link is invalid or has already expired.",
          );
        }
      } catch {
        if (!active) return;
        setTokenError("Unable to validate this password reset link.");
      } finally {
        if (active) setValidating(false);
      }
    })();

    return () => {
      active = false;
      window.removeEventListener("pagehide", handlePageHide);
      scheduleFragmentKeyEviction(RESET_TOKEN_SCOPE);
    };
  }, []);

  const meetsLength = newPassword.length >= 12;
  const passwordsMatch =
    newPassword.length > 0 &&
    confirmPassword.length > 0 &&
    newPassword === confirmPassword;

  async function handlePrepareKeys(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitError(null);

    if (newPassword.length < 12) {
      setSubmitError("New password must be at least 12 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setSubmitError("Passwords do not match.");
      return;
    }

    setBusyLabel("Generating fresh account keys & Emergency Kit locally...");
    try {
      const [keypair, kdfSalt, recoveryKey] = await Promise.all([
        generateIdentityKeyPair(),
        Promise.resolve(generateKdfSalt()),
        Promise.resolve(generateRecoveryKey()),
      ]);
      const { authVerifier, kek } = await deriveSplitPasswordKeys(
        newPassword,
        kdfSalt,
      );
      const [encryptedPrivateKey, recoveryEncryptedPrivateKey] =
        await Promise.all([
          wrapPrivateKeyWithKek(keypair.privateKeyPkcs8, kek),
          wrapPrivateKeyWithRecoveryKey(
            keypair.privateKeyPkcs8,
            recoveryKey.raw,
          ),
        ]);
      keypair.privateKeyPkcs8.fill(0);
      recoveryKey.raw.fill(0);

      setPrepared({
        kdfSaltB64: encodeBase64Url(kdfSalt),
        authVerifierB64: encodeBase64Url(authVerifier),
        publicKeyB64: encodeBase64Url(keypair.publicKey),
        encryptedPrivateKeyB64: encodeBase64Url(encryptedPrivateKey),
        recoveryEncryptedPrivateKeyB64: encodeBase64Url(
          recoveryEncryptedPrivateKey,
        ),
        recoveryKeyFormatted: recoveryKey.formatted,
      });
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Failed to generate fresh account keys.",
      );
    } finally {
      setBusyLabel(null);
    }
  }

  function handleDownloadKit() {
    if (!prepared) return;
    const contents = [
      "Gateward Zero-Knowledge Emergency Kit (Reset)",
      `Recovery Key: ${prepared.recoveryKeyFormatted}`,
      "",
      "Store this Emergency Kit offline in a safe place.",
      "This Recovery Key replaces any previous Recovery Key associated with your account.",
    ].join("\n");

    const blob = new Blob([contents], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "gateward-emergency-kit.txt";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setHasSavedKit(true);
  }

  async function handleFinalizeReset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token || !prepared) return;
    setSubmitError(null);

    if (!hasSavedKit || !kitConfirmed) {
      setSubmitError(
        "Download or copy your new Recovery Key and confirm backup before completing.",
      );
      return;
    }

    setBusyLabel("Updating password, rotating identity key & revoking sessions...");
    try {
      const res = await fetch("/api/auth/password-reset/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          kdf_salt: prepared.kdfSaltB64,
          auth_verifier: prepared.authVerifierB64,
          public_key: prepared.publicKeyB64,
          encrypted_private_key: prepared.encryptedPrivateKeyB64,
          recovery_encrypted_private_key:
            prepared.recoveryEncryptedPrivateKeyB64,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        key_version?: number;
        revoked_sessions?: number;
        cleared_prf_count?: number;
      } | null;

      if (!res.ok || !data?.ok) {
        throw new Error(
          data?.error ?? "Unable to complete password reset.",
        );
      }

      setCompleted({
        keyVersion: data.key_version ?? 2,
        revokedSessions: data.revoked_sessions ?? 0,
        clearedPrfCount: data.cleared_prf_count ?? 0,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Failed to complete password reset.",
      );
    } finally {
      setBusyLabel(null);
    }
  }

  if (validating) {
    return (
      <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
        <CardHeader>
          <CardTitle as="h1">Validating reset link</CardTitle>
          <CardDescription>
            Checking your single-use password reset token...
          </CardDescription>
        </CardHeader>
        <CardContent className="mt-4">
          <ProgressBar label="Verifying link" indeterminate />
        </CardContent>
      </Card>
    );
  }

  if (tokenError) {
    return (
      <Card padding="lg" className="border-t-2 border-t-danger gw-shadow-hero">
        <CardHeader>
          <CardTitle as="h1">Reset link unavailable</CardTitle>
          <CardDescription>{tokenError}</CardDescription>
        </CardHeader>
        <CardFooter className="mt-6">
          <Link
            href="/recovery"
            className={buttonStyles({ variant: "primary", size: "md" })}
          >
            Request a new reset link
          </Link>
        </CardFooter>
      </Card>
    );
  }

  if (completed) {
    return (
      <Card variant="accent" padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
        <div className="flex items-center gap-2 text-xs font-semibold text-accent">
          <CheckCircleIcon className="h-4 w-4" />
          <span>Password reset complete</span>
        </div>
        <h1 className="font-display mt-2 text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
          Fresh account keys are active (v{completed.keyVersion})
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
          Your new password and identity keypair are saved, and{" "}
          {completed.revokedSessions} existing session(s) have been signed out.
        </p>

        {completed.clearedPrfCount > 0 && (
          <div className="mt-4">
            <AlertBanner variant="info" title="Passkey vault unlock cleared">
              {completed.clearedPrfCount} existing Passkey Vault Unlock
              wrapper(s) were cleared for security after this reset. You can
              re-enable Passkey unlock anytime in Settings › Passkeys &amp;
              MFA after signing in.
            </AlertBanner>
          </div>
        )}

        <div className="mt-6">
          <Link
            href="/login"
            className={buttonStyles({ variant: "primary", size: "md" })}
          >
            Sign in with new password
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      {prepared ? (
        <form onSubmit={handleFinalizeReset} className="space-y-5">
          <CardHeader>
            <p className="text-xs font-semibold text-warning-fg">
              Step 2 of 2 · Back up new Emergency Kit
            </p>
            <CardTitle as="h1">Save your new Recovery Key</CardTitle>
            <CardDescription>
              This Recovery Key wraps your new identity keypair. Store it safely
              before finalizing your reset.
            </CardDescription>
          </CardHeader>

          <div className="rounded-xl border border-border bg-surface-subtle p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted">
                New Recovery Key
              </span>
              {hasSavedKit && (
                <Badge variant="accent" size="sm" dot>
                  Backup recorded
                </Badge>
              )}
            </div>
            <p className="mt-2 font-mono text-sm break-all text-accent select-all">
              {prepared.recoveryKeyFormatted}
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleDownloadKit}
                leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
              >
                Download Recovery Key (.txt)
              </Button>
              <CopyButton
                value={prepared.recoveryKeyFormatted}
                label="Copy key"
                copiedLabel="Copied"
                sensitive
                autoClearSeconds={30}
                variant="secondary"
                size="sm"
                onCopied={() => setHasSavedKit(true)}
                onError={(msg) => setSubmitError(msg)}
              />
            </div>
          </div>

          <Checkbox
            id="reset-kit-confirmed"
            checked={kitConfirmed}
            onChange={(e) => setKitConfirmed(e.target.checked)}
            label="I have saved my new Recovery Key offline and understand that unread items encrypted to my previous key cannot be decrypted."
          />

          {busyLabel && (
            <div className="rounded-lg border border-border bg-surface-subtle p-3">
              <ProgressBar label={busyLabel} indeterminate />
            </div>
          )}

          {submitError && (
            <AlertBanner variant="danger">{submitError}</AlertBanner>
          )}

          <CardFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busyLabel !== null}
              onClick={() => {
                setPrepared(null);
                setHasSavedKit(false);
                setKitConfirmed(false);
                setSubmitError(null);
              }}
            >
              Back
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={busyLabel !== null}
              disabled={!hasSavedKit || !kitConfirmed || busyLabel !== null}
            >
              Complete password reset
            </Button>
          </CardFooter>
        </form>
      ) : (
        <form onSubmit={handlePrepareKeys} className="space-y-5">
          <CardHeader>
            <p className="text-xs font-semibold text-accent">
              Step 1 of 2 · New password &amp; fresh keys
            </p>
            <CardTitle as="h1">Set a new password</CardTitle>
            <CardDescription>
              Your account, teams, billing plan, and File Request links remain
              intact. Unread items encrypted to your old key cannot be
              decrypted.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <Input
              id="reset-new-password"
              type="password"
              label="New password (12+ characters)"
              required
              minLength={12}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />

            <Input
              id="reset-confirm-password"
              type="password"
              label="Confirm new password"
              required
              minLength={12}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />

            <div className="flex flex-wrap gap-3 rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-xs">
              <span
                className={`inline-flex items-center gap-1.5 ${
                  meetsLength ? "text-accent" : "text-muted"
                }`}
              >
                <CheckCircleIcon className="h-3.5 w-3.5" />
                <span>12+ characters</span>
              </span>
              <span
                className={`inline-flex items-center gap-1.5 ${
                  passwordsMatch ? "text-accent" : "text-muted"
                }`}
              >
                <CheckCircleIcon className="h-3.5 w-3.5" />
                <span>Passwords match</span>
              </span>
            </div>

            {busyLabel && (
              <div className="rounded-lg border border-border bg-surface-subtle p-3">
                <ProgressBar label={busyLabel} indeterminate />
              </div>
            )}

            {submitError && (
              <AlertBanner variant="danger">{submitError}</AlertBanner>
            )}
          </CardContent>

          <CardFooter>
            <Link href="/login" className="text-xs text-muted hover:text-fg">
              Cancel
            </Link>
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={busyLabel !== null}
              leftIcon={<KeyIcon className="h-4 w-4" />}
            >
              Generate fresh keys
            </Button>
          </CardFooter>
        </form>
      )}
    </Card>
  );
}
