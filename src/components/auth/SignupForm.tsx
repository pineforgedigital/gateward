"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
  Checkbox,
  CheckCircleIcon,
  CopyButton,
  DownloadIcon,
  Input,
  KeyIcon,
  ProgressBar,
  ShieldIcon,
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

  const [progressStage, setProgressStage] = useState<{
    label: string;
    detail: string;
    value: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isWorking = progressStage !== null;
  const meetsLength = password.length >= 12;
  const passwordsMatch =
    password.length > 0 && confirmPassword.length > 0 && password === confirmPassword;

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
        "You must accept the Terms of Service, Acceptable Use Policy, and Privacy Policy.",
      );
      return;
    }

    setProgressStage({
      label: "Generating X25519 identity keypair & 256-bit Recovery Key...",
      detail: "Step 1 of 3 · Browser Web Crypto",
      value: 30,
    });

    try {
      const [keypair, kdfSalt, recoveryKey] = await Promise.all([
        generateIdentityKeyPair(),
        Promise.resolve(generateKdfSalt()),
        Promise.resolve(generateRecoveryKey()),
      ]);

      setProgressStage({
        label: "Deriving split PBKDF2 authentication & KEK keys locally...",
        detail: "Step 2 of 3 · Browser Web Crypto",
        value: 65,
      });

      const { authVerifier, kek } = await deriveSplitPasswordKeys(
        password,
        kdfSalt,
      );

      setProgressStage({
        label: "Wrapping private identity key with AES-256-GCM...",
        detail: "Step 3 of 3 · Zero Plaintext Sent",
        value: 92,
      });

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
      setProgressStage(null);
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

    setProgressStage({
      label: "Solving anti-abuse Proof-of-Work challenge off main thread...",
      detail: "Step 1 of 2 · Web Worker",
      value: 45,
    });

    try {
      const powHeaders = await buildPowHeaders("auth_signup");

      setProgressStage({
        label: "Provisioning zero-knowledge account & wrapped vault slot...",
        detail: "Step 2 of 2",
        value: 85,
      });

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
      setProgressStage(null);
    }
  }

  const currentStep = prepared ? 2 : 1;

  return (
    <Card padding="lg">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <Badge variant={currentStep === 1 ? "accent" : "neutral"} size="sm" dot>
            1. Credentials &amp; Keygen
          </Badge>
          <span aria-hidden="true" className="text-muted">
            /
          </span>
          <Badge
            variant={currentStep === 2 ? "warning" : "neutral"}
            size="sm"
            dot={currentStep === 2}
          >
            2. Recovery Key Backup
          </Badge>
        </div>
        <span className="font-mono text-[11px] text-muted">
          Step {currentStep} of 2
        </span>
      </div>

      {prepared ? (
        <form onSubmit={handleFinalizeSignup} className="space-y-5">
          <CardHeader>
            <p className="text-xs font-medium text-warning-fg">
              Required step · Save recovery key
            </p>
            <CardTitle>Back up your recovery key</CardTitle>
            <CardDescription>
              Your encryption keys were created inside your browser. Gateward
              cannot reset your password or recover encrypted items without this
              key.
            </CardDescription>
          </CardHeader>

          <div className="rounded-lg border border-border bg-surface-subtle p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-muted">
                Recovery key
              </p>
              {hasSavedRecoveryKey && (
                <Badge variant="accent" size="sm" dot>
                  Backup Recorded
                </Badge>
              )}
            </div>
            <p className="mt-2 font-mono text-sm leading-relaxed break-all text-accent select-all">
              {prepared.recoveryKeyFormatted}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleDownloadRecoveryKey}
                leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}
              >
                Download Recovery Key (.txt)
              </Button>
              <CopyButton
                value={prepared.recoveryKeyFormatted}
                label="Copy Key"
                copiedLabel="Copied"
                sensitive
                autoClearSeconds={30}
                variant="secondary"
                size="sm"
                onCopied={() => setHasSavedRecoveryKey(true)}
                onError={(msg) => setErrorMessage(msg)}
              />
            </div>
          </div>

          <div className="space-y-4">
            <Checkbox
              id="signup-recovery-confirmed"
              checked={recoveryConfirmed}
              onChange={(e) => setRecoveryConfirmed(e.target.checked)}
              label="I have saved my Recovery Key offline and understand that Gateward cannot recover my account keys if I lose both my password and this Recovery Key."
            />

            <Input
              id="recovery-last4"
              type="text"
              label="Confirm last 4 characters of your Recovery Key"
              monospace
              maxLength={4}
              value={lastFourInput}
              onChange={(e) => setLastFourInput(e.target.value)}
              placeholder="XXXX"
              className="w-36 uppercase"
            />
          </div>

          {progressStage && (
            <div className="rounded-md border border-border bg-surface-subtle p-3">
              <ProgressBar
                label={progressStage.label}
                detail={progressStage.detail}
                value={progressStage.value}
              />
            </div>
          )}

          {errorMessage && (
            <AlertBanner variant="danger">{errorMessage}</AlertBanner>
          )}

          <CardFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isWorking}
              onClick={() => {
                setPrepared(null);
                setHasSavedRecoveryKey(false);
                setRecoveryConfirmed(false);
                setLastFourInput("");
                setErrorMessage(null);
              }}
            >
              Back
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={isWorking}
              loadingLabel="Creating Account..."
              disabled={isWorking || !hasSavedRecoveryKey || !recoveryConfirmed}
            >
              Complete Account Setup
            </Button>
          </CardFooter>
        </form>
      ) : (
        <form onSubmit={handlePrepareAccount} className="space-y-5">
          <CardHeader>
            <p className="text-xs font-medium text-accent">
              Private account
            </p>
            <CardTitle>Create your Gateward account</CardTitle>
            <CardDescription>
              Your password never leaves your browser. All encryption keys are
              protected locally on your device.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <Input
              id="signup-email"
              type="email"
              label="Email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />

            <Input
              id="signup-password"
              type="password"
              label="Password (12+ characters)"
              required
              minLength={12}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />

            <Input
              id="signup-confirm"
              type="password"
              label="Confirm Password"
              required
              minLength={12}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />

            <div className="flex flex-wrap gap-3 rounded-md border border-border bg-surface-subtle px-3.5 py-2.5 font-mono text-[11px]">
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

            <div className="rounded-md border border-border bg-surface-subtle p-3.5">
              <Checkbox
                id="signup-tos"
                checked={tosAccepted}
                onChange={(e) => setTosAccepted(e.target.checked)}
                label={
                  <span>
                    I agree to the{" "}
                    <a
                      href="/legal/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline hover:text-accent-hover"
                    >
                      Terms of Service
                    </a>
                    ,{" "}
                    <a
                      href="/legal/acceptable-use"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline hover:text-accent-hover"
                    >
                      Acceptable Use Policy
                    </a>
                    , and{" "}
                    <a
                      href="/legal/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline hover:text-accent-hover"
                    >
                      Privacy Policy
                    </a>
                    .
                  </span>
                }
              />
              <p className="mt-1.5 pl-6 text-xs text-muted">
                Operated by Pineforge Digital LLC.
              </p>
            </div>

            {progressStage && (
              <div className="rounded-md border border-border bg-surface-subtle p-3">
                <ProgressBar
                  label={progressStage.label}
                  detail={progressStage.detail}
                  value={progressStage.value}
                />
              </div>
            )}

            {errorMessage && (
              <AlertBanner variant="danger">{errorMessage}</AlertBanner>
            )}
          </CardContent>

          <CardFooter>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg"
            >
              <ShieldIcon className="h-3.5 w-3.5 text-accent" />
              <span>Already have an account? Sign in</span>
            </Link>
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={isWorking}
              loadingLabel="Deriving Account Keys..."
              leftIcon={<KeyIcon className="h-3.5 w-3.5" />}
            >
              Generate Keys &amp; Continue
            </Button>
          </CardFooter>
        </form>
      )}
    </Card>
  );
}
