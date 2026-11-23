"use client";

import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  decodeBase64Url,
  deriveSplitPasswordKeys,
  encodeBase64Url,
  unwrapPrivateKeyWithKek,
} from "@/lib/crypto";

export function LoginForm() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isWorking, setIsWorking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handlePasskeyLogin() {
    setIsWorking(true);
    setErrorMessage(null);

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

      const assertion = await startAuthentication({ optionsJSON: options });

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

      router.push("/app/send");
      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Passkey sign-in failed.",
      );
    } finally {
      setIsWorking(false);
    }
  }

  async function handlePasswordLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsWorking(true);
    setErrorMessage(null);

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
      const { authVerifier, kek } = await deriveSplitPasswordKeys(
        password,
        decodeBase64Url(kdf_salt),
      );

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
        encrypted_private_key: string;
      };

      // Verify local key unwrap succeeds with KEK, then immediately wipe PKCS#8 bytes from RAM.
      const unwrapped = await unwrapPrivateKeyWithKek(
        decodeBase64Url(loginData.encrypted_private_key),
        kek,
      );
      unwrapped.fill(0);

      setPassword("");
      router.push("/app/send");
      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Sign-in failed.",
      );
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
      <p className="font-mono text-xs tracking-widest text-accent uppercase">
        Sender Authentication
      </p>
      <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
        Sign in to Gateward
      </h1>

      <div className="mt-6">
        <button
          type="button"
          onClick={handlePasskeyLogin}
          disabled={isWorking}
          className="flex w-full items-center justify-center rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
        >
          Sign in with Passkey
        </button>
      </div>

      <div className="my-6 flex items-center gap-3">
        <div className="h-px flex-1 bg-border" />
        <span className="font-mono text-[11px] text-muted uppercase">
          or password
        </span>
        <div className="h-px flex-1 bg-border" />
      </div>

      <form onSubmit={handlePasswordLogin} className="space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className="block font-mono text-xs text-muted uppercase"
          >
            Email
          </label>
          <input
            id="login-email"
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
          <div className="flex items-center justify-between">
            <label
              htmlFor="login-password"
              className="block font-mono text-xs text-muted uppercase"
            >
              Password
            </label>
            <Link
              href="/recovery"
              className="text-xs text-muted hover:text-accent"
            >
              Recover with Recovery Key
            </Link>
          </div>
          <input
            id="login-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3.5 py-2.5 text-sm text-zinc-100 focus:border-accent focus:outline-none"
          />
        </div>

        {errorMessage && (
          <p className="text-sm text-danger" role="alert">
            {errorMessage}
          </p>
        )}

        <button
          type="submit"
          disabled={isWorking}
          className="w-full rounded-md border border-border bg-elevated px-4 py-2.5 text-sm font-medium text-zinc-100 transition-colors hover:border-zinc-500 disabled:opacity-50"
        >
          {isWorking ? "Deriving Verifier..." : "Sign In with Password"}
        </button>
      </form>

      <div className="mt-6 border-t border-border pt-5 text-center text-xs text-muted">
        New to Gateward?{" "}
        <Link href="/signup" className="text-accent hover:underline">
          Create a zero-knowledge account
        </Link>
      </div>
    </div>
  );
}
