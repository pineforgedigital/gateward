"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  deriveSplitPasswordKeys,
  encodeBase64Url,
  generateIdentityKeyPair,
  generateKdfSalt,
  generateRecoveryKey,
  wrapPrivateKeyWithKek,
  wrapPrivateKeyWithRecoveryKey,
} from "@/lib/crypto";
import { buildPowHeaders } from "@/lib/security/pow-client";

interface PreparedAccountPayload {
  email: string;
  authVerifierB64: string;
  kdfSaltB64: string;
  publicKeyB64: string;
  encryptedPrivateKeyB64: string;
  recoveryEncryptedPrivateKeyB64: string;
  recoveryKeyFormatted: string;
}

export function SignupForm() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [tosAccepted, setTosAccepted] = useState(false);

  const [prepared, setPrepared] = useState<PreparedAccountPayload | null>(null);
  const [hasSavedRecoveryKey, setHasSavedRecoveryKey] = useState(false);
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);
  const [lastFourInput, setLastFourInput] = useState("");
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const [isWorking, setIsWorking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handlePrepareAccount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);

    if (password.length < 12) {
      setErrorMessage("Password must be at least 12 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }
    if (!tosAccepted) {
      setErrorMessage(
        "You must accept the Terms of Service and Acceptable Use Policy.",
      );
      return;
    }

    setIsWorking(true);
    try {
      const [keypair, kdfSalt, recoveryKey] = await Promise.all([
        generateIdentityKeyPair(),
        Promise.resolve(generateKdfSalt()),
        Promise.resolve(generateRecoveryKey()),
      ]);

      const { authVerifier, kek } = await deriveSplitPasswordKeys(
        password,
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
        email: email.trim().toLowerCase(),
        authVerifierB64: encodeBase64Url(authVerifier),
        kdfSaltB64: encodeBase64Url(kdfSalt),
        publicKeyB64: encodeBase64Url(keypair.publicKey),
        encryptedPrivateKeyB64: encodeBase64Url(encryptedPrivateKey),
        recoveryEncryptedPrivateKeyB64: encodeBase64Url(
          recoveryEncryptedPrivateKey,
        ),
        recoveryKeyFormatted: recoveryKey.formatted,
      });
      setPassword("");
      setConfirmPassword("");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to generate local identity keys.",
      );
    } finally {
      setIsWorking(false);
    }
  }

  function handleDownloadRecoveryKey() {
    if (!prepared) return;
    const contents = [
      "Gateward Zero-Knowledge Account Recovery Key",
      `Account: ${prepared.email}`,
      `Recovery Key: ${prepared.recoveryKeyFormatted}`,
      "",
      "Store this file offline in a safe place (e.g., password manager or encrypted drive).",
      "Gateward cannot reset your password or recover encrypted account keys without this key.",
    ].join("\n");

    const blob = new Blob([contents], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "gateward-recovery-key.txt";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setHasSavedRecoveryKey(true);
  }

  async function handleCopyRecoveryKey() {
    if (!prepared) return;
    try {
      await navigator.clipboard.writeText(prepared.recoveryKeyFormatted);
      setCopiedRecovery(true);
      setHasSavedRecoveryKey(true);
      window.setTimeout(() => setCopiedRecovery(false), 2000);
    } catch {
      setErrorMessage("Clipboard access blocked. Please download the key file.");
    }
  }

  async function handleFinalizeSignup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!prepared) return;
    setErrorMessage(null);

    const expectedLastFour = prepared.recoveryKeyFormatted.slice(-4);
    if (lastFourInput.trim().toUpperCase() !== expectedLastFour) {
      setErrorMessage(
        "The last 4 characters do not match your Recovery Key.",
      );
      return;
    }

    if (!hasSavedRecoveryKey || !recoveryConfirmed) {
      setErrorMessage(
        "Download or copy your Recovery Key and confirm you have stored it.",
      );
      return;
    }

    setIsWorking(true);
    try {
      const powHeaders = await buildPowHeaders("auth_signup");
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...powHeaders,
        },
        body: JSON.stringify({
          email: prepared.email,
          auth_verifier: prepared.authVerifierB64,
          kdf_salt: prepared.kdfSaltB64,
          public_key: prepared.publicKeyB64,
          encrypted_private_key: prepared.encryptedPrivateKeyB64,
          recovery_encrypted_private_key:
            prepared.recoveryEncryptedPrivateKeyB64,
          tos_accepted: true,
        }),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Signup failed.");
      }

      router.push("/app");
      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to complete signup.",
      );
    } finally {
      setIsWorking(false);
    }
  }

  if (prepared) {
    return (
      <form
        onSubmit={handleFinalizeSignup}
        className="rounded-lg border border-border bg-surface p-6 sm:p-8"
      >
        <p className="font-mono text-xs tracking-widest text-warning uppercase">
          Mandatory Step · Save Recovery Key
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          Back up your 256-bit Recovery Key
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          Your X25519 identity keypair was generated locally in your browser.
          Gateward cannot reset your password without this Recovery Key.
        </p>

        <div className="mt-5 rounded-md border border-border bg-canvas p-4">
          <p className="font-mono text-xs text-muted uppercase">Recovery Key</p>
          <p className="mt-2 font-mono text-sm leading-relaxed break-all text-accent select-all">
            {prepared.recoveryKeyFormatted}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handleDownloadRecoveryKey}
              className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
            >
              Download Recovery Key (.txt)
            </button>
            <button
              type="button"
              onClick={handleCopyRecoveryKey}
              className="rounded-md border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500"
            >
              {copiedRecovery ? "Copied" : "Copy Key"}
            </button>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          <label className="flex items-start gap-3 text-xs leading-relaxed text-zinc-300">
            <input
              type="checkbox"
              checked={recoveryConfirmed}
              onChange={(e) => setRecoveryConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-border bg-canvas accent-accent"
            />
            <span>
              I have saved my Recovery Key offline and understand that Gateward
              cannot recover my account keys if I lose both my password and this
              Recovery Key.
            </span>
          </label>

          <div>
            <label
              htmlFor="recovery-last4"
              className="block font-mono text-xs text-muted uppercase"
            >
              Confirm last 4 characters of your Recovery Key
            </label>
            <input
              id="recovery-last4"
              type="text"
              maxLength={4}
              value={lastFourInput}
              onChange={(e) => setLastFourInput(e.target.value)}
              placeholder="XXXX"
              className="mt-1.5 w-36 rounded-md border border-border bg-canvas px-3 py-2 font-mono text-sm uppercase text-zinc-100 focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        {errorMessage && (
          <p className="mt-4 text-sm text-danger" role="alert">
            {errorMessage}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <button
            type="button"
            disabled={isWorking}
            onClick={() => {
              setPrepared(null);
              setHasSavedRecoveryKey(false);
              setRecoveryConfirmed(false);
              setLastFourInput("");
              setErrorMessage(null);
            }}
            className="text-xs text-muted hover:text-zinc-200"
          >
            Back
          </button>
          <button
            type="submit"
            disabled={
              isWorking || !hasSavedRecoveryKey || !recoveryConfirmed
            }
            className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isWorking ? "Creating Account..." : "Complete Account Setup"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={handlePrepareAccount}
      className="rounded-lg border border-border bg-surface p-6 sm:p-8"
    >
      <p className="font-mono text-xs tracking-widest text-accent uppercase">
        Zero-Knowledge Account
      </p>
      <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
        Create your Gateward account
      </h1>
      <p className="mt-2 text-sm text-zinc-400">
        Your password never leaves this browser. Split-key PBKDF2 derives an
        authentication verifier for the server and keeps your key-encryption key
        local.
      </p>

      <div className="mt-6 space-y-4">
        <div>
          <label
            htmlFor="signup-email"
            className="block font-mono text-xs text-muted uppercase"
          >
            Email
          </label>
          <input
            id="signup-email"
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
            htmlFor="signup-password"
            className="block font-mono text-xs text-muted uppercase"
          >
            Password (12+ characters)
          </label>
          <input
            id="signup-password"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 text-sm text-zinc-100 focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="signup-confirm"
            className="block font-mono text-xs text-muted uppercase"
          >
            Confirm Password
          </label>
          <input
            id="signup-confirm"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 text-sm text-zinc-100 focus:border-accent focus:outline-none"
          />
        </div>

        <label className="flex items-start gap-3 rounded-md border border-border bg-canvas p-3.5 text-xs leading-relaxed text-zinc-300">
          <input
            type="checkbox"
            checked={tosAccepted}
            onChange={(e) => setTosAccepted(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-border bg-surface accent-accent"
          />
          <span>
            I agree to the{" "}
            <a
              href="/legal/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline hover:text-emerald-300"
            >
              Terms of Service
            </a>{" "}
            and{" "}
            <a
              href="/legal/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline hover:text-emerald-300"
            >
              Privacy Policy
            </a>{" "}
            operated by Pineforge Digital LLC, and acknowledge that Gateward is
            an ephemeral transfer service (not HIPAA-compliant or intended for
            Protected Health Information).
          </span>
        </label>
      </div>

      {errorMessage && (
        <p className="mt-4 text-sm text-danger" role="alert">
          {errorMessage}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
        <Link href="/login" className="text-xs text-muted hover:text-zinc-200">
          Already have an account? Sign in
        </Link>
        <button
          type="submit"
          disabled={isWorking}
          className="rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
        >
          {isWorking ? "Deriving Account Keys..." : "Generate Keys & Continue"}
        </button>
      </div>
    </form>
  );
}
