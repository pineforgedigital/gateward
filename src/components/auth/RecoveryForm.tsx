"use client";

import Link from "next/link";
import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  CheckCircleIcon,
  Input,
  KeyIcon,
  ProgressBar,
  buttonStyles,
} from "@/components/ui";
import {
  computeRecoveryProof,
  decodeBase64Url,
  encodeBase64Url,
  rewrapPrivateKeyWithNewPassword,
} from "@/lib/crypto";

export function RecoveryForm() {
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

  const isWorking = stage !== null;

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
      const initRes = await fetch("/api/auth/recovery/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
          "Unwrapping X25519 private key & re-encrypting under new password...",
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

  if (recovered) {
    return (
      <Card variant="accent" padding="lg">
        <div className="flex items-center gap-2 font-mono text-xs tracking-widest text-accent uppercase">
          <CheckCircleIcon className="h-4 w-4" />
          <span>Keys Re-Wrapped</span>
        </div>
        <h1 className="mt-2 text-xl font-semibold text-fg sm:text-2xl">
          Account password updated
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
          Your X25519 private key was unwrapped locally and re-wrapped under
          your new password. All prior sessions have been signed out.
        </p>
        <div className="mt-6">
          <Link
            href="/login"
            className={buttonStyles({ variant: "primary", size: "md" })}
          >
            Sign In with New Password
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card padding="lg">
      <div className="mb-5 flex flex-wrap items-center gap-1.5 border-b border-border pb-4 font-mono text-[10px]">
        <Badge
          variant={stage?.step === 1 || !stage ? "warning" : "neutral"}
          size="sm"
        >
          1. Challenge
        </Badge>
        <span aria-hidden="true" className="text-muted">
          /
        </span>
        <Badge variant={stage?.step === 2 ? "accent" : "neutral"} size="sm">
          2. Local Re-Wrap
        </Badge>
        <span aria-hidden="true" className="text-muted">
          /
        </span>
        <Badge variant={stage?.step === 3 ? "accent" : "neutral"} size="sm">
          3. Complete
        </Badge>
      </div>

      <form onSubmit={handleRecover} className="space-y-5">
        <CardHeader>
          <p className="font-mono text-xs tracking-widest text-warning-fg uppercase">
            Zero-Knowledge Recovery
          </p>
          <CardTitle>Recover your account keys</CardTitle>
          <CardDescription>
            Enter your 256-bit Recovery Key to unwrap your identity private key
            locally and re-encrypt it under a new password.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <Input
            id="recovery-email"
            type="email"
            label="Account Email"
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
            label="New Password (12+ characters)"
            required
            minLength={12}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />

          <Input
            id="recovery-confirm-password"
            type="password"
            label="Confirm New Password"
            required
            minLength={12}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />

          {stage && (
            <div className="rounded-md border border-border bg-surface-subtle p-3">
              <ProgressBar
                label={stage.label}
                detail={`Stage ${stage.step} of 3`}
                value={stage.value}
              />
            </div>
          )}

          {errorMessage && (
            <AlertBanner variant="danger">{errorMessage}</AlertBanner>
          )}
        </CardContent>

        <CardFooter>
          <Link href="/login" className="text-xs text-muted hover:text-fg">
            Back to sign in
          </Link>
          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={isWorking}
            loadingLabel="Unwrapping & Re-Encrypting..."
            leftIcon={<KeyIcon className="h-3.5 w-3.5" />}
          >
            Reset Password
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
