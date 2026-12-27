"use client";

import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import Link from "next/link";
import { useState } from "react";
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
  CheckCircleIcon,
  FingerprintIcon,
  Input,
  KeyIcon,
  MailIcon,
  ProgressBar,
  Tabs,
  type TabItem,
} from "@/components/ui";
import {
  computeRecoveryProof,
  decodeBase64Url,
  encodeBase64Url,
  rewrapPrivateKeyWithNewPassword,
} from "@/lib/crypto";
import { buildPowHeaders } from "@/lib/security/pow-client";

export function RecoveryForm() {
  // Tier 1: Passkey sign-in -> Settings Passkey-assisted password reset
  const [passkeyEmail, setPasskeyEmail] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  // Tier 2: 256-bit Recovery Key
  const [email, setEmail] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [stage, setStage] = useState<{
    step: 1 | 2 | 3;
    label: string;
    value: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recovered, setRecovered] = useState(false);

  // Tier 3: Email Reset Escape Hatch
  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  const isWorking = stage !== null;
  const meetsLength = newPassword.length >= 12;
  const passwordsMatch =
    newPassword.length > 0 &&
    confirmPassword.length > 0 &&
    newPassword === confirmPassword;

  async function handlePasskeySignInForReset() {
    setPasskeyError(null);
    setPasskeyBusy(true);
    try {
      const optionsRes = await fetch("/api/auth/passkeys/login/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          passkeyEmail.trim()
            ? { email: passkeyEmail.trim().toLowerCase() }
            : {},
        ),
      });
      if (!optionsRes.ok) {
        const err = (await optionsRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Unable to start passkey sign-in.");
      }

      const { challenge_id, options } = (await optionsRes.json()) as {
        challenge_id: string;
        options: PublicKeyCredentialRequestOptionsJSON;
      };

      const assertion = await startAuthentication({ optionsJSON: options });
      const verifyRes = await fetch("/api/auth/passkeys/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge_id, response: assertion }),
      });
      if (!verifyRes.ok) {
        const err = (await verifyRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Passkey verification failed.");
      }

      // Full document navigation loads /app's document CSP (including BYOS https: connect-src)
      // instead of retaining /recovery's narrower pre-auth CSP across Next.js SPA transitions.
      window.location.assign(
        new URL(
          "/app/settings?tab=security&action=passkey-reset",
          window.location.origin,
        ).toString(),
      );
    } catch (err) {
      setPasskeyError(
        err instanceof Error ? err.message : "Passkey sign-in failed.",
      );
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function handleRecover(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);

    if (newPassword.length < 12) {
      setErrorMessage("New password must be at least 12 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    setStage({
      step: 1,
      label: "Requesting ephemeral server recovery challenge...",
      value: 25,
    });

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const powHeaders = await buildPowHeaders("password_reset");
      const initRes = await fetch("/api/auth/recovery/init", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...powHeaders },
        body: JSON.stringify({ email: normalizedEmail }),
      });

      if (!initRes.ok) {
        const err = (await initRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error ?? "Unable to initiate recovery for that account.",
        );
      }

      const initData = (await initRes.json()) as {
        challenge_id: string;
        server_ephemeral_public_key: string;
        recovery_encrypted_private_key: string;
      };

      setStage({
        step: 2,
        label:
          "Unlocking your private key locally & protecting it under your new password...",
        value: 65,
      });

      const rewrapped = await rewrapPrivateKeyWithNewPassword(
        decodeBase64Url(initData.recovery_encrypted_private_key),
        recoveryKey,
        newPassword,
      );

      let proof: Uint8Array;
      try {
        proof = await computeRecoveryProof(
          rewrapped.privateKeyPkcs8,
          decodeBase64Url(initData.server_ephemeral_public_key),
          initData.challenge_id,
        );
      } finally {
        rewrapped.privateKeyPkcs8.fill(0);
      }

      setStage({
        step: 3,
        label: "Submitting cryptographic proof & revoking old sessions...",
        value: 92,
      });

      const completeRes = await fetch("/api/auth/recovery/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id: initData.challenge_id,
          recovery_proof: encodeBase64Url(proof),
          kdf_salt: encodeBase64Url(rewrapped.kdfSalt),
          auth_verifier: encodeBase64Url(rewrapped.authVerifier),
          encrypted_private_key: encodeBase64Url(rewrapped.encryptedPrivateKey),
        }),
      });

      if (!completeRes.ok) {
        const err = (await completeRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Account recovery failed.");
      }

      setRecoveryKey("");
      setNewPassword("");
      setConfirmPassword("");
      setRecovered(true);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Recovery failed. Verify your email and Recovery Key.",
      );
    } finally {
      setStage(null);
    }
  }

  async function handleRequestEmailReset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setResetError(null);
    setResetBusy(true);

    try {
      const powHeaders = await buildPowHeaders("password_reset");
      const res = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...powHeaders,
        },
        body: JSON.stringify({ email: resetEmail.trim().toLowerCase() }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Unable to send password reset email.");
      }
      setResetSent(true);
    } catch (err) {
      setResetError(
        err instanceof Error
          ? err.message
          : "Unable to request password reset.",
      );
    } finally {
      setResetBusy(false);
    }
  }

  if (recovered) {
    return (
      <Card variant="accent" padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
        <div className="flex items-center gap-2 text-xs font-semibold text-accent">
          <CheckCircleIcon className="h-4 w-4" />
          <span>Keys re-wrapped cleanly</span>
        </div>
        <h1 className="font-display mt-2 text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
          Account password updated
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
          Your private key was unlocked locally and sealed under your new
          password. All prior sessions have been signed out.
        </p>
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

  const recoveryTabs: TabItem[] = [
    {
      id: "recovery-key",
      label: "Recovery Key",
      badge: (
        <Badge variant="success" size="sm">
          Zero data loss
        </Badge>
      ),
      content: (
        <form onSubmit={handleRecover} className="space-y-4">
          <p className="text-sm text-fg-secondary">
            Enter the 256-bit Recovery Key from your Emergency Kit to unwrap your
            vault locally and set a new password with zero data loss.
          </p>

          <Input
            id="recovery-email"
            type="email"
            label="Account email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />

          <Input
            id="recovery-key-input"
            type="text"
            label="Recovery Key (GW-XXXX-...)"
            monospace
            required
            value={recoveryKey}
            onChange={(e) => setRecoveryKey(e.target.value)}
            placeholder="GW-XXXX-XXXX-..."
          />

          <Input
            id="recovery-new-password"
            type="password"
            label="New password (12+ characters)"
            required
            minLength={12}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />

          <Input
            id="recovery-confirm-password"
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

          {stage && (
            <div className="rounded-lg border border-border bg-surface-subtle p-3">
              <ProgressBar
                label={stage.label}
                detail={`Step ${stage.step} of 3`}
                value={stage.value}
              />
            </div>
          )}

          {errorMessage && (
            <AlertBanner variant="danger">{errorMessage}</AlertBanner>
          )}

          <div className="pt-2">
            <Button
              type="submit"
              variant="primary"
              size="md"
              fullWidth
              loading={isWorking}
              loadingLabel="Unwrapping & Re-Encrypting..."
              leftIcon={<KeyIcon className="h-4 w-4" />}
            >
              Reset password with Recovery Key
            </Button>
          </div>
        </form>
      ),
    },
    {
      id: "passkey",
      label: "Passkey",
      badge: (
        <Badge variant="success" size="sm">
          Zero data loss
        </Badge>
      ),
      content: (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-fg-secondary">
            If you enrolled a compatible Passkey (such as 1Password, a hardware
            FIDO2 key, or Touch ID / Windows Hello), sign in with your passkey
            first. Gateward can unlock your vault locally and let you set a new
            password with all existing keys intact.
          </p>

          <Input
            id="passkey-reset-email"
            type="email"
            label="Account email (optional)"
            autoComplete="email"
            value={passkeyEmail}
            onChange={(e) => setPasskeyEmail(e.target.value)}
            placeholder="you@company.com"
          />

          {passkeyError && (
            <AlertBanner
              variant="danger"
              onDismiss={() => setPasskeyError(null)}
            >
              {passkeyError}
            </AlertBanner>
          )}

          <Button
            type="button"
            variant="primary"
            size="md"
            fullWidth
            loading={passkeyBusy}
            loadingLabel="Waiting for passkey..."
            leftIcon={<FingerprintIcon className="h-4 w-4" />}
            onClick={() => void handlePasskeySignInForReset()}
          >
            Sign in with Passkey to reset password
          </Button>
        </div>
      ),
    },
    {
      id: "email-reset",
      label: "Email reset",
      content: resetSent ? (
        <div className="space-y-4">
          <AlertBanner variant="success">
            If an account exists for <strong>{resetEmail}</strong>, we sent a
            single-use reset link valid for 30 minutes.
          </AlertBanner>
          <p className="text-sm text-fg-secondary">
            Open the link from your inbox to set a new password and generate a
            fresh zero-knowledge Emergency Kit.
          </p>
        </div>
      ) : (
        <form
          onSubmit={(e) => void handleRequestEmailReset(e)}
          className="space-y-4"
        >
          <AlertBanner variant="warning" title="Fresh key rotation notice">
            Because Gateward never stores your password or decryption keys,
            resetting without your Passkey or Recovery Key creates a brand-new
            encryption keypair. Your account, teams, billing, and File Request links
            stay intact, while unread items encrypted to your old key cannot be
            decrypted.
          </AlertBanner>

          <Input
            id="email-reset-input"
            type="email"
            label="Account email"
            required
            autoComplete="email"
            value={resetEmail}
            onChange={(e) => setResetEmail(e.target.value)}
            placeholder="you@company.com"
          />

          {resetError && (
            <AlertBanner variant="danger" onDismiss={() => setResetError(null)}>
              {resetError}
            </AlertBanner>
          )}

          <Button
            type="submit"
            variant="primary"
            size="md"
            fullWidth
            loading={resetBusy}
            loadingLabel="Sending reset link..."
            leftIcon={<MailIcon className="h-4 w-4" />}
          >
            Send password reset email
          </Button>
        </form>
      ),
    },
  ];

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      <CardHeader>
        <p className="text-xs font-semibold text-accent">Account recovery</p>
        <CardTitle as="h1">Recover access to Gateward</CardTitle>
        <CardDescription>
          Choose the option you have available. Passkeys and Recovery Keys
          preserve all encrypted history; email reset rotates to a fresh keypair.
        </CardDescription>
      </CardHeader>

      <CardContent className="mt-5">
        <Tabs
          items={recoveryTabs}
          defaultValue="recovery-key"
          ariaLabel="Password recovery options"
        />
      </CardContent>

      <CardFooter className="mt-6">
        <Link href="/login" className="text-xs font-medium text-muted hover:text-fg">
          Back to sign in
        </Link>
        <Link
          href="/signup"
          className="text-xs font-medium text-accent hover:underline"
        >
          Create a new account
        </Link>
      </CardFooter>
    </Card>
  );
}
