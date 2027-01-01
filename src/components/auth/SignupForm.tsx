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
  firstName: string;
  lastName: string;
  authVerifierB64: string;
  kdfSaltB64: string;
  publicKeyB64: string;
  encryptedPrivateKeyB64: string;
  recoveryEncryptedPrivateKeyB64: string;
  recoveryKeyFormatted: string;
}

type SignupStep = 1 | 2 | 3;

export interface SignupFormProps {
  readonly initialEmail?: string;
  readonly selectedPlan?: "pro" | "team" | null;
  readonly selectedInterval?: "monthly" | "yearly" | null;
  readonly orgInviteToken?: string | null;
  readonly invitedOrg?: {
    readonly organizationName: string;
    readonly role: string;
    readonly email: string;
  } | null;
  readonly inviteExpiredOrInvalid?: boolean;
}

export function SignupForm({
  initialEmail = "",
  selectedPlan = null,
  selectedInterval = null,
  orgInviteToken = null,
  invitedOrg = null,
  inviteExpiredOrInvalid = false,
}: SignupFormProps = {}) {
  // Step 1: Name & Email
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState(() => invitedOrg?.email ?? initialEmail);
  const [alreadyRegisteredEmail, setAlreadyRegisteredEmail] = useState<
    string | null
  >(null);

  // Step 2: 6-digit Email OTP
  const [step, setStep] = useState<SignupStep>(1);
  const [otpCode, setOtpCode] = useState("");
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [otpStatusNote, setOtpStatusNote] = useState<string | null>(null);
  const [signupVerificationToken, setSignupVerificationToken] = useState<
    string | null
  >(null);

  // Step 3: Vault Password, Keygen & Recovery Key Backup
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

  useEffect(() => {
    if (resendCooldownSec <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      setResendCooldownSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [resendCooldownSec]);

  const isWorking = progressStage !== null;
  const meetsLength = password.length >= 12;
  const passwordsMatch =
    password.length > 0 &&
    confirmPassword.length > 0 &&
    password === confirmPassword;

  async function requestSignupOtp(options?: { isResend?: boolean }) {
    const cleanFirst = firstName.trim();
    const cleanLast = lastName.trim();
    const normalizedEmail = email.trim().toLowerCase();

    if (!cleanFirst || !cleanLast) {
      setErrorMessage("Enter your first and last name to continue.");
      return;
    }
    if (!normalizedEmail) {
      setErrorMessage("Enter a valid email address.");
      return;
    }

    setErrorMessage(null);
    setAlreadyRegisteredEmail(null);
    setOtpStatusNote(null);

    setProgressStage({
      label: "Checking browser security...",
      detail: "Step 1 of 2 · Local check",
      value: 40,
    });

    try {
      const powHeaders = await buildPowHeaders("auth_signup");

      setProgressStage({
        label: options?.isResend
          ? "Sending a fresh 6-digit verification code..."
          : "Checking email and sending 6-digit verification code...",
        detail: "Step 2 of 2",
        value: 80,
      });

      const res = await fetch("/api/auth/signup/otp/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...powHeaders,
        },
        body: JSON.stringify({
          first_name: cleanFirst,
          last_name: cleanLast,
          email: normalizedEmail,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        already_registered?: boolean;
        email?: string;
        cooldown_seconds?: number;
        retry_after_seconds?: number;
        code?: string;
        error?: string;
      } | null;

      if (!res.ok) {
        if (
          data?.code === "OTP_COOLDOWN" &&
          typeof data.retry_after_seconds === "number"
        ) {
          setResendCooldownSec(data.retry_after_seconds);
        }
        throw new Error(
          data?.error ?? "Could not send a verification code right now.",
        );
      }

      if (data?.already_registered) {
        setAlreadyRegisteredEmail(data.email ?? normalizedEmail);
        return;
      }

      setEmail(data?.email ?? normalizedEmail);
      setOtpCode("");
      setResendCooldownSec(data?.cooldown_seconds ?? 60);
      setStep(2);
      if (options?.isResend) {
        setOtpStatusNote("A fresh 6-digit verification code has been sent.");
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Could not send a verification code right now.",
      );
    } finally {
      setProgressStage(null);
    }
  }

  async function handleStep1Submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await requestSignupOtp();
  }

  async function handleVerifyOtp(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setOtpStatusNote(null);

    const normalizedOtp = otpCode.replace(/\D/g, "");
    if (normalizedOtp.length !== 6) {
      setErrorMessage("Enter the 6-digit verification code from your email.");
      return;
    }

    setProgressStage({
      label: "Verifying your 6-digit email code...",
      detail: "Confirming email ownership",
      value: 65,
    });

    try {
      const res = await fetch("/api/auth/signup/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          otp_code: normalizedOtp,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        email?: string;
        first_name?: string;
        last_name?: string;
        signup_verification_token?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.signup_verification_token) {
        throw new Error(
          data?.error ?? "Verification failed. Check your code and try again.",
        );
      }

      setSignupVerificationToken(data.signup_verification_token);
      if (data.first_name) setFirstName(data.first_name);
      if (data.last_name) setLastName(data.last_name);
      if (data.email) setEmail(data.email);
      setOtpCode("");
      setStep(3);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Verification failed. Check your code and try again.",
      );
    } finally {
      setProgressStage(null);
    }
  }

  async function handlePrepareAccount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);

    if (!signupVerificationToken) {
      setErrorMessage("Please verify your email address before continuing.");
      setStep(1);
      return;
    }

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
      label: "Creating your private encryption & recovery keys...",
      detail: "Step 1 of 3 · In your browser",
      value: 30,
    });

    try {
      const [keypair, kdfSalt, recoveryKey] = await Promise.all([
        generateIdentityKeyPair(),
        Promise.resolve(generateKdfSalt()),
        Promise.resolve(generateRecoveryKey()),
      ]);

      setProgressStage({
        label: "Securing your password locally...",
        detail: "Step 2 of 3 · Never sent to server",
        value: 65,
      });

      const { authVerifier, kek } = await deriveSplitPasswordKeys(
        password,
        kdfSalt,
      );

      setProgressStage({
        label: "Sealing your private key backup...",
        detail: "Step 3 of 3 · Almost ready",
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
        firstName: firstName.trim(),
        lastName: lastName.trim(),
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
      `Name: ${prepared.firstName} ${prepared.lastName}`.trim(),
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
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setHasSavedRecoveryKey(true);
  }

  async function handleFinalizeSignup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!prepared || !signupVerificationToken) return;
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
      label: "Running quick browser verification...",
      detail: "Step 1 of 2 · Local check",
      value: 45,
    });

    try {
      const powHeaders = await buildPowHeaders("auth_signup");

      setProgressStage({
        label: "Finishing account setup...",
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
          signup_verification_token: signupVerificationToken,
          ...(orgInviteToken ? { org_invite_token: orgInviteToken } : {}),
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
          code?: string;
        } | null;
        if (err?.code === "INVALID_SIGNUP_TOKEN") {
          setSignupVerificationToken(null);
          setPrepared(null);
          setHasSavedRecoveryKey(false);
          setRecoveryConfirmed(false);
          setLastFourInput("");
          setStep(1);
        }
        throw new Error(err?.error ?? "Signup failed.");
      }

      const signupJson = (await res.json().catch(() => null)) as {
        joined_organizations?: Array<{ id: string; name: string; role: string }>;
      } | null;

      setSignupVerificationToken(null);
      const joinedTeam = (signupJson?.joined_organizations?.length ?? 0) > 0;
      const nextPath = joinedTeam
        ? "/app/team"
        : selectedPlan
          ? "/app/billing"
          : "/app";
      window.location.assign(
        new URL(nextPath, window.location.origin).toString(),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to complete signup.",
      );
    } finally {
      setProgressStage(null);
    }
  }

  const displayStep = step === 3 && prepared ? 4 : step;

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
          <Badge
            variant={displayStep === 1 ? "accent" : "success"}
            size="sm"
            dot={displayStep === 1}
          >
            1. Name &amp; email
          </Badge>
          <span aria-hidden="true" className="text-muted">
            /
          </span>
          <Badge
            variant={
              displayStep === 2
                ? "accent"
                : displayStep > 2
                  ? "success"
                  : "neutral"
            }
            size="sm"
            dot={displayStep === 2}
          >
            2. Verify email
          </Badge>
          <span aria-hidden="true" className="text-muted">
            /
          </span>
          <Badge
            variant={
              displayStep === 3
                ? "accent"
                : displayStep > 3
                  ? "success"
                  : "neutral"
            }
            size="sm"
            dot={displayStep === 3}
          >
            3. Password
          </Badge>
          <span aria-hidden="true" className="text-muted">
            /
          </span>
          <Badge
            variant={displayStep === 4 ? "warning" : "neutral"}
            size="sm"
            dot={displayStep === 4}
          >
            4. Recovery key
          </Badge>
        </div>
        <span className="text-xs font-medium tabular-nums text-muted">
          Step {displayStep} of 4
        </span>
      </div>

      {step === 1 && (
        <form onSubmit={handleStep1Submit} className="space-y-5">
          <CardHeader>
            <p className="text-xs font-medium text-accent">
              Zero-knowledge account
            </p>
            <CardTitle as="h1">Create your Gateward account</CardTitle>
            <CardDescription>
              Start with your name and email. We&apos;ll send a 6-digit code to
              verify your address before generating your local encryption keys.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {invitedOrg && (
              <AlertBanner
                variant="info"
                title={`Invited to join ${invitedOrg.organizationName}`}
              >
                Finish creating your account with{" "}
                <strong className="font-semibold text-fg">
                  {invitedOrg.email}
                </strong>{" "}
                to join as <strong className="font-semibold text-fg">{invitedOrg.role}</strong>{" "}
                with your own zero-knowledge encryption keys.
              </AlertBanner>
            )}
            {inviteExpiredOrInvalid && !invitedOrg && (
              <AlertBanner variant="warning" title="Team invitation unavailable">
                This invitation link has expired or been revoked. You can still
                create a Gateward account below and request a fresh team invite.
              </AlertBanner>
            )}
            {selectedPlan && (
              <AlertBanner variant="info" title="Selected plan">
                Starting with{" "}
                <strong className="font-semibold text-fg">
                  {selectedPlan === "pro" ? "Pro" : "Team"}
                </strong>
                {selectedInterval
                  ? ` (${selectedInterval === "yearly" ? "Yearly billing" : "Monthly billing"})`
                  : ""}{" "}
                . You can complete billing in Billing right after creating your
                account.
              </AlertBanner>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="signup-first-name"
                type="text"
                label="First name"
                required
                maxLength={80}
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Jordan"
              />
              <Input
                id="signup-last-name"
                type="text"
                label="Last name"
                required
                maxLength={80}
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Taylor"
              />
            </div>

            <Input
              id="signup-email"
              type="email"
              label="Work or personal email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (alreadyRegisteredEmail) {
                  setAlreadyRegisteredEmail(null);
                }
              }}
              placeholder="you@company.com"
            />

            {alreadyRegisteredEmail && (
              <AlertBanner variant="info" title="Account already exists">
                <p>
                  An account is already registered for{" "}
                  <span className="font-medium text-fg">
                    {alreadyRegisteredEmail}
                  </span>
                  . Sign in instead to access your vault.
                </p>
                <div className="mt-3">
                  <Link
                    href={`/login?email=${encodeURIComponent(alreadyRegisteredEmail)}`}
                    className={buttonStyles({ variant: "primary", size: "sm" })}
                  >
                    Sign in with this email
                  </Link>
                </div>
              </AlertBanner>
            )}

            {progressStage && (
              <div className="rounded-lg border border-border bg-canvas p-3">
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
              loadingLabel="Sending Verification Code..."
            >
              Send Verification Code
            </Button>
          </CardFooter>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={handleVerifyOtp} className="space-y-5">
          <CardHeader>
            <p className="text-xs font-medium text-accent">
              Email confirmation
            </p>
            <CardTitle as="h1">Check your inbox for a 6-digit code</CardTitle>
            <CardDescription>
              We sent a 6-digit verification code to{" "}
              <span className="font-medium text-fg">{email}</span>. The code
              expires in 10 minutes.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <Input
              id="signup-otp"
              type="text"
              inputMode="numeric"
              label="6-digit verification code"
              monospace
              required
              maxLength={6}
              autoComplete="one-time-code"
              value={otpCode}
              onChange={(e) =>
                setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="000000"
              wrapperClassName="w-44"
              className="tabular-nums tracking-widest"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>Didn&apos;t receive the code? Check your spam folder.</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isWorking || resendCooldownSec > 0}
                onClick={() => void requestSignupOtp({ isResend: true })}
              >
                {resendCooldownSec > 0
                  ? `Resend code in ${resendCooldownSec}s`
                  : "Resend code"}
              </Button>
            </div>

            {otpStatusNote && (
              <AlertBanner variant="info">{otpStatusNote}</AlertBanner>
            )}

            {progressStage && (
              <div className="rounded-lg border border-border bg-canvas p-3">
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
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isWorking}
              onClick={() => {
                setStep(1);
                setOtpCode("");
                setErrorMessage(null);
                setOtpStatusNote(null);
              }}
            >
              Use a different email
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={isWorking}
              loadingLabel="Verifying Code..."
              disabled={isWorking || otpCode.length !== 6}
            >
              Verify Email &amp; Continue
            </Button>
          </CardFooter>
        </form>
      )}

      {step === 3 &&
        (prepared ? (
          <form onSubmit={handleFinalizeSignup} className="space-y-5">
            <CardHeader>
              <p className="text-xs font-medium text-warning-fg">
                Required step · Save recovery key
              </p>
              <CardTitle as="h1">Back up your recovery key</CardTitle>
              <CardDescription>
                Your encryption keys were created inside your browser. Gateward
                cannot reset your password or recover encrypted items without
                this key.
              </CardDescription>
            </CardHeader>

            <div className="rounded-lg border border-border bg-surface-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted">Recovery key</p>
                {hasSavedRecoveryKey && (
                  <Badge variant="accent" size="sm" dot>
                    Backup recorded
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
                wrapperClassName="w-36"
                className="uppercase"
              />
            </div>

            {(!hasSavedRecoveryKey || !recoveryConfirmed) && (
              <p className="text-xs text-muted">
                Download or copy your Recovery Key above and check the confirmation box before finishing setup.
              </p>
            )}

            {progressStage && (
              <div className="rounded-lg border border-border bg-canvas p-3">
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
                disabled={
                  isWorking ||
                  !hasSavedRecoveryKey ||
                  !recoveryConfirmed ||
                  lastFourInput.trim().length !== 4
                }
              >
                Complete Account Setup
              </Button>
            </CardFooter>
          </form>
        ) : (
          <form onSubmit={handlePrepareAccount} className="space-y-5">
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success" size="sm" dot>
                  Email verified
                </Badge>
                <span className="text-xs text-muted">{email}</span>
              </div>
              <CardTitle as="h1">Set your vault password</CardTitle>
              <CardDescription>
                Your password never leaves your browser. All encryption keys are
                derived and wrapped locally on your device.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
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
                label="Confirm password"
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

              <div className="rounded-lg border border-border bg-canvas p-3.5">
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
                <div className="rounded-lg border border-border bg-canvas p-3">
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
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isWorking}
                onClick={() => {
                  setSignupVerificationToken(null);
                  setPassword("");
                  setConfirmPassword("");
                  setErrorMessage(null);
                  setStep(1);
                }}
              >
                Start over
              </Button>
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
        ))}
    </Card>
  );
}
