"use client";

import Link from "next/link";
import { useState } from "react";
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

  const [isWorking, setIsWorking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recovered, setRecovered] = useState(false);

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

    setIsWorking(true);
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
      setIsWorking(false);
    }
  }

  if (recovered) {
    return (
      <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Keys Re-Wrapped
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          Account password updated
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400">
          Your X25519 private key was unwrapped locally and re-wrapped under
          your new password. All prior sessions have been signed out.
        </p>
        <div className="mt-6">
          <Link
            href="/login"
            className="inline-flex rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            Sign In with New Password
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleRecover}
      className="rounded-lg border border-border bg-surface p-6 sm:p-8"
    >
      <p className="font-mono text-xs tracking-widest text-warning uppercase">
        Zero-Knowledge Recovery
      </p>
      <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
        Recover your account keys
      </h1>
      <p className="mt-2 text-sm text-zinc-400">
        Enter your 256-bit Recovery Key to unwrap your identity private key
        locally and re-encrypt it under a new password.
      </p>

      <div className="mt-6 space-y-4">
        <div>
          <label
            htmlFor="recovery-email"
            className="block font-mono text-xs text-muted uppercase"
          >
            Account Email
          </label>
          <input
            id="recovery-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="recovery-key-input"
            className="block font-mono text-xs text-muted uppercase"
          >
            Recovery Key (GW-XXXX-...)
          </label>
          <input
            id="recovery-key-input"
            type="text"
            required
            value={recoveryKey}
            onChange={(e) => setRecoveryKey(e.target.value)}
            placeholder="GW-XXXX-XXXX-..."
            className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="recovery-new-password"
            className="block font-mono text-xs text-muted uppercase"
          >
            New Password (12+ characters)
          </label>
          <input
            id="recovery-new-password"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 text-sm text-zinc-100 focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="recovery-confirm-password"
            className="block font-mono text-xs text-muted uppercase"
          >
            Confirm New Password
          </label>
          <input
            id="recovery-confirm-password"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 text-sm text-zinc-100 focus:border-accent focus:outline-none"
          />
        </div>
      </div>

      {errorMessage && (
        <p className="mt-4 text-sm text-danger" role="alert">
          {errorMessage}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
        <Link href="/login" className="text-xs text-muted hover:text-zinc-200">
          Back to sign in
        </Link>
        <button
          type="submit"
          disabled={isWorking}
          className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
        >
          {isWorking ? "Unwrapping & Re-Encrypting..." : "Reset Password"}
        </button>
      </div>
    </form>
  );
}
