"use client";

import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
  FingerprintIcon,
  Input,
  KeyIcon,
  ProgressBar,
  ShieldIcon,
} from "@/components/ui";
import {
  decodeBase64Url,
  deriveSplitPasswordKeys,
  encodeBase64Url,
  unwrapPrivateKeyWithKek,
} from "@/lib/crypto";

export interface LoginFormProps {
  initialEmail?: string;
}

export function LoginForm({ initialEmail = "" }: LoginFormProps) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(
    null,
  );
  const [mfaCode, setMfaCode] = useState("");
  const pendingMfaKekRef = useRef<CryptoKey | null>(null);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [authMethod, setAuthMethod] = useState<
    "passkey" | "password" | "mfa" | null
  >(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      pendingMfaKekRef.current = null;
    };
  }, []);

  const isWorking = authMethod !== null;

  async function handlePasskeyLogin() {
    setErrorMessage(null);
    setAuthMethod("passkey");
    setStatusLabel("Starting Passkey sign-in...");

    try {
      const optionsRes = await fetch("/api/auth/passkeys/login/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          email.trim() ? { email: email.trim().toLowerCase() } : {},
        ),
      });

      if (!optionsRes.ok) {
        const err = (await optionsRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Failed to initiate Passkey login.");
      }

      const { challenge_id, options } = (await optionsRes.json()) as {
        challenge_id: string;
        options: PublicKeyCredentialRequestOptionsJSON;
      };

      setStatusLabel("Waiting for Passkey verification...");
      const assertion = await startAuthentication({ optionsJSON: options });

      setStatusLabel("Verifying Passkey signature...");
      const verifyRes = await fetch("/api/auth/passkeys/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id,
          response: assertion,
        }),
      });

      if (!verifyRes.ok) {
        const err = (await verifyRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Passkey authentication failed.");
      }

      // Full document navigation loads /app's document CSP (including BYOS https: connect-src)
      // instead of retaining /login's narrower pre-auth CSP across Next.js SPA transitions.
      window.location.assign(new URL("/app", window.location.origin).toString());
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Passkey sign-in failed.",
      );
    } finally {
      setStatusLabel(null);
      setAuthMethod(null);
    }
  }

  async function handlePasswordLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setAuthMethod("password");
    setStatusLabel("Preparing secure sign-in...");

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const saltRes = await fetch("/api/auth/login/salt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail }),
      });

      if (!saltRes.ok) {
        const err = (await saltRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Enter a valid email address.");
      }

      const { kdf_salt } = (await saltRes.json()) as { kdf_salt: string };
      setStatusLabel("Verifying credentials locally in your browser...");
      const { authVerifier, kek } = await deriveSplitPasswordKeys(
        password,
        decodeBase64Url(kdf_salt),
      );

      setStatusLabel("Authenticating session...");
      const loginRes = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: normalizedEmail,
          auth_verifier: encodeBase64Url(authVerifier),
        }),
      });

      if (!loginRes.ok) {
        const err = (await loginRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(err?.error ?? "Invalid email or password.");
      }

      const loginData = (await loginRes.json()) as {
        mfa_required?: boolean;
        mfa_challenge_token?: string;
        encrypted_private_key?: string;
      };

      if (loginData.mfa_required && loginData.mfa_challenge_token) {
        pendingMfaKekRef.current = kek;
        setMfaChallengeToken(loginData.mfa_challenge_token);
        setMfaCode("");
        setPassword("");
        return;
      }

      if (!loginData.encrypted_private_key) {
        throw new Error("Incomplete sign-in response.");
      }

      setStatusLabel("Unlocking your encrypted workspace...");
      // Verify local key unwrap succeeds with KEK, then immediately wipe PKCS#8 bytes from RAM.
      const unwrapped = await unwrapPrivateKeyWithKek(
        decodeBase64Url(loginData.encrypted_private_key),
        kek,
      );
      unwrapped.fill(0);

      setPassword("");
      window.location.assign(new URL("/app", window.location.origin).toString());
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Sign-in failed.",
      );
    } finally {
      setStatusLabel(null);
      setAuthMethod(null);
    }
  }

  async function handleMfaVerify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mfaChallengeToken) return;

    setErrorMessage(null);
    setAuthMethod("mfa");
    setStatusLabel("Verifying two-factor code...");

    try {
      const verifyRes = await fetch("/api/auth/login/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mfa_challenge_token: mfaChallengeToken,
          code: mfaCode.trim(),
        }),
      });

      const verifyData = (await verifyRes.json().catch(() => null)) as {
        encrypted_private_key?: string;
        error?: string;
      } | null;

      if (!verifyRes.ok) {
        throw new Error(
          verifyData?.error ?? "Invalid authenticator or backup code.",
        );
      }

      if (verifyData?.encrypted_private_key && pendingMfaKekRef.current) {
        setStatusLabel("Unlocking your encrypted workspace...");
        const unwrapped = await unwrapPrivateKeyWithKek(
          decodeBase64Url(verifyData.encrypted_private_key),
          pendingMfaKekRef.current,
        );
        unwrapped.fill(0);
      }

      pendingMfaKekRef.current = null;
      setMfaChallengeToken(null);
      setMfaCode("");
      window.location.assign(new URL("/app", window.location.origin).toString());
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Two-factor verification failed.",
      );
    } finally {
      setStatusLabel(null);
      setAuthMethod(null);
    }
  }

  return (
    <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-accent">
            Sender sign-in
          </p>
          <Badge variant="neutral" size="sm">
            Zero-knowledge login
          </Badge>
        </div>
        <CardTitle as="h1">Sign in to Gateward</CardTitle>
        <CardDescription>
          Your password stays inside your browser. Only a privacy-preserving
          proof reaches Gateward.
        </CardDescription>
      </CardHeader>

      <CardContent className="mt-6 space-y-6">
        {mfaChallengeToken ? (
          <form onSubmit={handleMfaVerify} className="space-y-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-fg">
                Two-factor verification
              </p>
              <p className="text-xs leading-relaxed text-fg-secondary">
                Enter the 6-digit code from your authenticator app, or one of
                your single-use backup codes.
              </p>
            </div>

            <Input
              id="login-mfa-code"
              type="text"
              autoFocus
              monospace
              autoComplete="one-time-code"
              label="Authenticator or backup code"
              placeholder="123456 or XXXXX-XXXXX"
              required
              wrapperClassName="w-60"
              className="tabular-nums tracking-wider"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
            />

            {statusLabel && (
              <div className="rounded-lg border border-border bg-canvas p-3">
                <ProgressBar
                  label={statusLabel}
                  detail="Two-factor check"
                  indeterminate
                />
              </div>
            )}

            {errorMessage && (
              <AlertBanner variant="danger">{errorMessage}</AlertBanner>
            )}

            <div className="space-y-2">
              <Button
                type="submit"
                variant="primary"
                size="lg"
                fullWidth
                loading={authMethod === "mfa"}
                disabled={isWorking && authMethod !== "mfa"}
                loadingLabel="Verifying..."
                leftIcon={<ShieldIcon className="h-4 w-4" />}
              >
                Verify &amp; Sign In
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="md"
                fullWidth
                disabled={isWorking}
                onClick={() => {
                  pendingMfaKekRef.current = null;
                  setMfaChallengeToken(null);
                  setMfaCode("");
                  setErrorMessage(null);
                }}
              >
                Back to sign in
              </Button>
            </div>
          </form>
        ) : (
          <>
        <div className="space-y-2">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            fullWidth
            loading={authMethod === "passkey"}
            loadingLabel="Waiting for passkey..."
            disabled={isWorking && authMethod !== "passkey"}
            onClick={handlePasskeyLogin}
            leftIcon={<FingerprintIcon className="h-4 w-4 text-accent" />}
          >
            Sign in with Passkey
          </Button>
          <p className="text-center text-[11px] text-muted">
            Supports Touch ID, Face ID, Windows Hello &amp; security keys
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted">
            or password
          </span>
          <div className="h-px flex-1 bg-border" />
        </div>

        <form onSubmit={handlePasswordLogin} className="space-y-4">
          <Input
            id="login-email"
            type="email"
            label="Email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />

          <Input
            id="login-password"
            type="password"
            label="Password"
            labelAction={
              <Link
                href="/recovery"
                className="text-xs font-medium text-accent transition-colors hover:underline"
              >
                Forgot password?
              </Link>
            }
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          {statusLabel && (
            <div className="rounded-lg border border-border bg-canvas p-3">
              <ProgressBar
                label={statusLabel}
                detail="In-browser verification"
                indeterminate
              />
            </div>
          )}

          {errorMessage && (
            <AlertBanner variant="danger">{errorMessage}</AlertBanner>
          )}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            loading={authMethod === "password"}
            disabled={isWorking && authMethod !== "password"}
            loadingLabel="Authenticating..."
            leftIcon={<KeyIcon className="h-4 w-4" />}
          >
            Sign In with Password
          </Button>
        </form>
          </>
        )}
      </CardContent>

      <CardFooter className="mt-6">
        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
          <ShieldIcon className="h-3.5 w-3.5 text-accent" />
          <span>Protected end-to-end inside your browser</span>
        </span>
        <Link
          href="/signup"
          className="text-xs font-medium text-accent hover:underline"
        >
          Create an account
        </Link>
      </CardFooter>
    </Card>
  );
}
